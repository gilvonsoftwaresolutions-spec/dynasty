import 'reflect-metadata';
import { InMemoryEmailSender, InMemorySmsSender } from '@dm/contracts';
import { applyApiConventions, applyRequestProtection, ProtectionModule } from '@dm/platform';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IdentityModule,
  type AccountStore,
  type CallerResolver,
  type PasswordStore,
} from '../index.js';
import { ScryptPasswordHasher } from '../infrastructure/scrypt-password-hasher.js';
import type { PasswordChange } from '../application/password.service.js';

// Expiry, limits, session revocation and the event are tested against PostgreSQL in
// apps/api/test/password.int-spec.ts.
const hasher = new ScryptPasswordHasher();
const email = 'jane@example.com';
const phone = '+254712345678';
const current = 'correct horse';
const next = 'battery staple';

let storedHash = '';
let codeHash = '';
let used = false;
let known = true;
let hits = 0;
let changes: PasswordChange[] = [];
let resets: string[] = [];

const store: PasswordStore = {
  issue: async (_to, hash) => {
    if (known) codeHash = hash;
    return known;
  },
  takeAttempt: async () => (codeHash ? { id: 't1', codeHash } : undefined),
  reset: async (_tokenId, newHash) => {
    if (used) return false;
    used = true;
    resets.push(newHash);
    return true;
  },
  findActiveHash: async (userId) => (userId === 'u1' ? storedHash : undefined),
  change: async (change) => {
    changes.push(change);
    storedHash = change.newHash;
    return true;
  },
};
// Stands in for task 5.
const callers: CallerResolver = {
  resolve: async (req) => {
    const userId = (req as { headers: Record<string, string> }).headers['x-test-user'];
    return userId ? { userId, roles: ['rider'], sessionId: 's1' } : null;
  },
};
const mail = new InMemoryEmailSender();
const texts = new InMemorySmsSender();

@Module({
  imports: [
    ProtectionModule.register({
      databaseUrl: '',
      redisUrl: '',
      store: { execute: () => Promise.reject(new Error('not used')) },
      counter: { hit: async () => ({ count: ++hits, resetSeconds: 60 }) },
    }),
    IdentityModule.register({
      database: {} as AccountStore,
      passwords: store,
      callers,
      email: mail,
      sms: texts,
    }),
  ],
})
class TestModule {}

describe('password addresses', () => {
  let app: INestApplication;
  let originalHash: string;
  beforeAll(async () => {
    originalHash = await hasher.hash(current);
    app = await NestFactory.create(TestModule, { logger: false });
    applyApiConventions(app);
    applyRequestProtection(app);
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    storedHash = originalHash;
    codeHash = '';
    used = false;
    known = true;
    hits = 0;
    changes = [];
    resets = [];
    mail.sent.length = 0;
    texts.sent.length = 0;
  });

  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(`/api/v1/auth/password/${path}`).send(body);
  const change = (body: object, userId = 'u1') => post('change', body).set('x-test-user', userId);
  const codeIn = (text: string) => /\b\d{8}\b/.exec(text)![0];

  it('sends the reset code by email or by SMS, as asked', async () => {
    await post('forgot', { email: ' JANE@example.com ' }).expect(200);
    expect(mail.sent.map((m) => m.to)).toEqual([email]);
    expect(texts.sent).toHaveLength(0);
    expect(codeHash).not.toContain(codeIn(mail.sent[0]!.text));

    await post('forgot', { phone: '0712 345 678' }).expect(200);
    expect(texts.sent.map((m) => m.to)).toEqual([phone]);
    expect(mail.sent).toHaveLength(1);
  });

  it('answers the same whether or not the account exists', async () => {
    const first = await post('forgot', { email }).expect(200);
    known = false;
    codeHash = '';
    const second = await post('forgot', { email: 'nobody@example.com' }).expect(200);
    expect(second.body).toEqual(first.body);
    expect(mail.sent).toHaveLength(1);
  });

  it('refuses a reset for an unknown account exactly as it refuses a wrong code', async () => {
    const body = { email, code: '00000000', password: next };
    const unknown = await post('reset', body).expect(400);
    await post('forgot', { email }).expect(200);
    const wrongCode = codeIn(mail.sent[0]!.text) === '00000000' ? '11111111' : '00000000';
    const wrong = await post('reset', { ...body, code: wrongCode }).expect(400);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(resets).toHaveLength(0);
  });

  it('resets once with the right code', async () => {
    await post('forgot', { email }).expect(200);
    const body = { email, code: codeIn(mail.sent[0]!.text), password: next };
    const reply = await post('reset', body).expect(200, { reset: true });
    expect(reply.headers['cache-control']).toBe('no-store');
    await post('reset', body).expect(400);
    expect(resets).toHaveLength(1);
    expect(await hasher.verify(next, resets[0])).toBe(true);
  });

  it('changes the password once and keeps the calling session', async () => {
    const body = { currentPassword: current, newPassword: next };
    await change(body).expect(200, { changed: true });
    // The same request again: the current password is no longer right.
    await change(body).expect(400);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ userId: 'u1', keepSessionId: 's1', oldHash: originalHash });
    expect(await hasher.verify(next, changes[0]!.newHash)).toBe(true);
  });

  it('refuses a change with no sign-in, before looking at the input', async () => {
    const reply = await post('change', {}).expect(401);
    expect(reply.body.error.code).toBe('NOT_SIGNED_IN');
    await post('change', { currentPassword: current, newPassword: next }).expect(401);
    expect(changes).toHaveLength(0);
  });

  it('refuses a wrong current password, and an account that is no longer active', async () => {
    const reply = await change({ currentPassword: 'wrong one', newPassword: next }).expect(400);
    expect(reply.body.error.details.fields).toEqual({ currentPassword: 'is wrong' });
    await change({ currentPassword: current, newPassword: next }, 'suspended').expect(401);
    expect(changes).toHaveLength(0);
  });

  it.each([
    ['forgot', {}],
    ['forgot', { email: 'nope' }],
    ['forgot', { phone: '12' }],
    ['forgot', { email, phone }],
    ['forgot', { email, userId: 'u1' }],
    ['reset', { email, password: next }],
    ['reset', { email, code: '123', password: next }],
    ['reset', { code: '12345678', password: next }],
    ['reset', { email, code: '12345678', password: 'short' }],
    ['reset', { email, code: '12345678', password: 'x'.repeat(129) }],
    ['reset', { email, code: '12345678', password: next, userId: 'u2' }],
    ['change', {}],
    ['change', { newPassword: next }],
    ['change', { currentPassword: current, newPassword: 'short' }],
    ['change', { currentPassword: current, newPassword: current }],
    ['change', { currentPassword: current, newPassword: next, userId: 'u2' }],
    // The same password written with a different kind of character.
    ['change', { currentPassword: 'password1', newPassword: 'password\uFF11' }],
  ])('refuses bad input to %s: %o', async (path, body) => {
    const reply = await post(path, body).set('x-test-user', 'u1').expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(mail.sent).toHaveLength(0);
    expect(changes).toHaveLength(0);
    expect(resets).toHaveLength(0);
  });

  // Longer, because every request does a deliberately slow hash.
  it('limits asking from one network address', { timeout: 30_000 }, async () => {
    for (let i = 0; i < 20; i++) await post('forgot', { email }).expect(200);
    await post('forgot', { email }).expect(429);
  });
});

import 'reflect-metadata';
import { InMemoryEmailSender } from '@dm/contracts';
import { applyApiConventions, applyRequestProtection, ProtectionModule } from '@dm/platform';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IdentityModule, type AccountStore, type VerificationStore } from '../index.js';

// Expiry, reuse and per-account limits are tested against PostgreSQL in
// apps/api/test/email-verification.int-spec.ts.
let known = true;
let codeHash = '';
let confirmed = 0;
let hits = 0;
const fakeStore: VerificationStore = {
  issue: async (_email, hash) => {
    if (known) codeHash = hash;
    return known;
  },
  takeAttempt: async () => (codeHash ? { id: 't1', codeHash } : undefined),
  confirm: async () => ++confirmed === 1,
};
const sender = new InMemoryEmailSender();
const email = 'jane@example.com';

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
      verification: fakeStore,
      email: sender,
    }),
  ],
})
class TestModule {}

describe('email verification addresses', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    applyApiConventions(app);
    applyRequestProtection(app);
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    known = true;
    codeHash = '';
    confirmed = 0;
    hits = 0;
    sender.sent.length = 0;
  });
  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(`/api/v1/auth/email/${path}`).send(body);
  const sentCode = () => /\b\d{8}\b/.exec(sender.sent.at(-1)!.text)![0];

  it('emails a code that confirms once, and stores only its hash', async () => {
    await post('verify-request', { email: ' JANE@example.com ' }).expect(200);
    expect(sender.sent[0]!.to).toBe(email);
    const code = sentCode();
    expect(codeHash).toMatch(/^scrypt\$/);
    expect(codeHash).not.toContain(code);

    const wrong = code === '00000000' ? '11111111' : '00000000';
    await post('verify', { email, code: wrong }).expect(400);
    expect(confirmed).toBe(0);
    await post('verify', { email, code }).expect(200, { verified: true });
    await post('verify', { email, code }).expect(400);
  });

  it('answers the same when nothing is sent', async () => {
    const first = await post('verify-request', { email }).expect(200);
    known = false;
    const second = await post('verify-request', { email: 'nobody@example.com' }).expect(200);
    expect(second.body).toEqual(first.body);
    expect(sender.sent).toHaveLength(1);
  });

  it.each([
    ['verify-request', {}],
    ['verify-request', { email: 'nope' }],
    ['verify-request', { email, userId: 'x' }],
    ['verify', { email }],
    ['verify', { email, code: '123' }],
    ['verify', { email, code: 12345678 }],
    ['verify', { code: '12345678' }],
  ])('refuses bad input to %s: %o', async (path, body) => {
    const reply = await post(path, body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(sender.sent).toHaveLength(0);
  });

  // Longer, because every request does a deliberately slow hash.
  it('limits resending from one network address', { timeout: 30_000 }, async () => {
    for (let i = 0; i < 20; i++) await post('verify-request', { email }).expect(200);
    const reply = await post('verify-request', { email }).expect(429);
    expect(reply.headers['retry-after']).toBe('60');
  });
});

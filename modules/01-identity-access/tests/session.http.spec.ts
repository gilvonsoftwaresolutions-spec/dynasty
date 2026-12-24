import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { applyApiConventions, applyRequestProtection, ProtectionModule } from '@dm/platform';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSignIn, IdentityModule, type AccountStore, type SessionStore } from '../index.js';
import { ScryptPasswordHasher } from '../infrastructure/scrypt-password-hasher.js';

// Rotation, reuse, expiry and races are tested against PostgreSQL in
// apps/api/test/session.int-spec.ts. Here: what the addresses accept and answer.
const userId = randomUUID();
const password = 'correct horse';
let passwordHash = '';
let sessions = new Set<string>();
let opens = 0;
let accepts = true;
let rotations: string[] = [];
let revoked: string[] = [];

const accounts: AccountStore = {
  create: () => Promise.reject(new Error('not used')),
  find: async () => ({
    id: userId,
    accountType: 'rider',
    email: 'jane@example.com',
    phone: null,
    status: 'active',
    passwordHash,
  }),
  recordLogin: async () => {},
};
const store: SessionStore = {
  open: async ({ sessionId }) => {
    opens++;
    if (accepts) sessions.add(sessionId);
    return accepts;
  },
  rotate: async (oldHash) => {
    rotations.push(oldHash);
    const [sessionId] = sessions;
    return sessionId ? { outcome: 'rotated', userId, sessionId } : { outcome: 'refused' };
  },
  revoke: async ({ sessionId }) => {
    revoked.push(sessionId);
    sessions.delete(sessionId);
  },
  findActive: async ({ sessionId }) =>
    sessions.has(sessionId) ? { roles: ['rider'], secondFactor: 'not_set_up' } : undefined,
};

@Module({
  imports: [
    ProtectionModule.register({
      databaseUrl: '',
      redisUrl: '',
      store: { execute: () => Promise.reject(new Error('not used')) },
      counter: { hit: async () => ({ count: 1, resetSeconds: 60 }) },
    }),
    IdentityModule.register({ database: accounts, signIn: createSignIn({ database: store }) }),
  ],
})
class TestModule {}

describe('session addresses', () => {
  let app: INestApplication;
  const post = (path: string) => request(app.getHttpServer()).post(`/api/v1/auth/${path}`);
  const login = () => post('login').send({ email: 'jane@example.com', password });
  const logout = (token: string) => post('logout').set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    passwordHash = await new ScryptPasswordHasher().hash(password);
    app = await NestFactory.create(TestModule, { logger: false });
    applyApiConventions(app);
    applyRequestProtection(app);
    await app.init();
  });
  afterAll(() => app?.close());
  beforeEach(() => {
    sessions = new Set();
    opens = 0;
    accepts = true;
    rotations = [];
    revoked = [];
  });

  it('gives both tokens at login, never cached, and keeps only a hash', async () => {
    const reply = await login().expect(200);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(Object.keys(reply.body).sort()).toEqual(['accessToken', 'refreshToken', 'user']);
    expect(reply.body.refreshToken).toMatch(/^[\w-]{43}$/);

    const { refreshToken } = reply.body as { refreshToken: string };
    const renewed = await post('refresh').send({ refreshToken }).expect(200);
    expect(renewed.headers['cache-control']).toBe('no-store');
    expect(Object.keys(renewed.body).sort()).toEqual(['accessToken', 'refreshToken']);
    expect(renewed.body.refreshToken).not.toBe(reply.body.refreshToken);
    expect(rotations[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives no tokens when the password changed during the login', async () => {
    accepts = false;
    const reply = await login().expect(401);
    expect(reply.body.accessToken).toBeUndefined();
    expect(opens).toBe(1);
  });

  it.each([
    ['nothing', undefined],
    ['an empty body', {}],
    ['an empty token', { refreshToken: '' }],
    ['a number', { refreshToken: 5 }],
    ['a very long token', { refreshToken: 'a'.repeat(201) }],
    ['an unknown field', { refreshToken: 'abc', userId: 'x' }],
    ['a list', ['abc']],
  ])('refuses %s on refresh before looking anything up', async (_name, body) => {
    const reply = await post('refresh').send(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(rotations).toEqual([]);
  });

  it('answers 401 for a refresh token that is not accepted', async () => {
    const reply = await post('refresh').send({ refreshToken: 'unknown' }).expect(401);
    expect(reply.body.error.code).toBe('NOT_SIGNED_IN');
  });

  it('lets only a signed-in user log out', async () => {
    const { body } = await login().expect(200);
    for (const header of [
      '',
      'Bearer ',
      `Basic ${body.accessToken}`,
      `Bearer ${body.accessToken}x`,
      `Bearer ${body.refreshToken}`,
    ]) {
      await post('logout').set('Authorization', header).send({}).expect(401);
    }
    expect(revoked).toEqual([]);
  });

  it('logs out once: the access token stops working at once', async () => {
    const { body } = await login().expect(200);
    const { refreshToken } = body as { refreshToken: string };
    const reply = await logout(body.accessToken).send({ refreshToken }).expect(200);
    expect(reply.body).toEqual({ loggedOut: true });
    await logout(body.accessToken).expect(401);
    expect(revoked).toHaveLength(1);
  });

  it('logs out with no body, and refuses a bad one', async () => {
    const { body } = await login().expect(200);
    await logout(body.accessToken).send({ everyone: true }).expect(400);
    expect(revoked).toEqual([]);
    await logout(body.accessToken).expect(200);
  });
});

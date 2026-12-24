import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DomainError, InMemoryIdempotencyStore } from '@dm/contracts';
import { applyApiConventions, ProtectionModule } from '@dm/platform';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LoginAttempt, StoredAccount } from '../application/accounts.js';
import { IdentityModule, type AccountStore } from '../index.js';

let accounts: StoredAccount[] = [];
let attempts: LoginAttempt[] = [];

// The real store is tested against PostgreSQL in apps/api/test/auth.int-spec.ts.
const store: AccountStore = {
  create: async (input) => {
    if (accounts.some((a) => input.email && a.email === input.email)) {
      throw new DomainError('CONFLICT', 'taken');
    }
    const account: StoredAccount = { ...input, id: `u${accounts.length + 1}`, status: 'active' };
    accounts.push(account);
    const { passwordHash: _hash, status: _status, ...shown } = account;
    return shown;
  },
  find: async (identifier) =>
    accounts.find((a) =>
      'email' in identifier ? a.email === identifier.email : a.phone === identifier.phone,
    ),
  recordLogin: async (attempt) => void attempts.push(attempt),
};

const password = 'correct horse';
const person = {
  accountType: 'customer',
  email: 'jane@example.com',
  phone: '0712345678',
  password,
};

// Repeat protection as the API has it (task 46), with the in-memory fake behind it.
const protection = () =>
  ProtectionModule.register({
    databaseUrl: '',
    redisUrl: '',
    store: new InMemoryIdempotencyStore(),
  });

describe('register and login addresses', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(
      { ...IdentityModule.register({ database: store }), imports: [protection()] },
      { logger: false },
    );
    applyApiConventions(app);
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    accounts = [];
    attempts = [];
  });
  const register = (body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const login = (body: object) =>
    request(app.getHttpServer()).post('/api/v1/auth/login').send(body);

  const registerAs = (key: string, body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', key)
      .send(body);

  it('registers once for one key, and compares the whole body, password too', async () => {
    const key = randomUUID();
    const first = await registerAs(key, person).expect(200);
    const again = await registerAs(key, person).expect(200);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const changed = await registerAs(key, { ...person, password: 'another horse' }).expect(409);
    expect(changed.body.error.code).toBe('CONFLICT');
    expect(accounts).toHaveLength(1);
  });

  it('asks for a key, and a refused attempt does not use it up', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/register').send(person).expect(400);
    const key = randomUUID();
    await registerAs(key, { ...person, password: 'short' }).expect(400);
    expect(accounts).toHaveLength(0);
    await registerAs(key, person).expect(200);
  });

  it.each(['customer', 'rider', 'driver', 'restaurant'])('registers a %s', async (accountType) => {
    const reply = await register({ ...person, accountType }).expect(200);
    expect(reply.body).toEqual({
      user: { id: 'u1', accountType, email: person.email, phone: '+254712345678' },
    });
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it.each(['admin', 'ops', 'finance', 'support'])('refuses to register %s', async (accountType) => {
    await register({ ...person, accountType }).expect(400);
    expect(accounts).toHaveLength(0);
  });

  it.each([
    ['no email or phone', { accountType: 'customer', password }],
    ['a bad email', { ...person, email: 'nope' }],
    ['a bad phone', { ...person, phone: '12' }],
    ['a short password', { ...person, password: 'short' }],
    ['a huge password', { ...person, password: 'x'.repeat(129) }],
    ['a missing password', { accountType: 'customer', email: person.email }],
    ['an unknown field', { ...person, status: 'active' }],
  ])('refuses %s', async (_name, body) => {
    const reply = await register(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(accounts).toHaveLength(0);
  });

  it('answers CONFLICT with status 409', async () => {
    await register(person).expect(200);
    const reply = await register(person).expect(409);
    expect(reply.body.error.code).toBe('CONFLICT');
    expect(accounts).toHaveLength(1);
  });

  it('logs in by email or by phone, however it is typed', async () => {
    await register(person).expect(200);
    await login({ email: ' JANE@example.com', password }).expect(200);
    const reply = await login({ phone: '+254 712 345 678', password }).expect(200);
    expect(reply.body.user.id).toBe('u1');
    expect(JSON.stringify(reply.body)).not.toContain('scrypt');
    expect(attempts.map((a) => a.outcome)).toEqual(['success', 'success']);
  });

  it('gives the same answer for every refused login', async () => {
    await register(person).expect(200);
    const refused = async (body: object) => (await login(body).expect(401)).body;
    const wrong = await refused({ email: person.email, password: 'wrong password' });
    const unknown = await refused({ email: 'nobody@example.com', password });
    accounts[0]!.status = 'suspended';
    const suspended = await refused({ email: person.email, password });
    accounts[0]!.status = 'deleted';
    const deleted = await refused({ phone: person.phone, password });

    expect(wrong.error.code).toBe('NOT_SIGNED_IN');
    for (const body of [unknown, suspended, deleted]) expect(body).toEqual(wrong);
    expect(attempts.map((a) => [a.userId, a.outcome])).toEqual([
      ['u1', 'wrong_password'],
      [null, 'unknown_user'],
      ['u1', 'account_suspended'],
      ['u1', 'account_deleted'],
    ]);
  });

  it.each([
    ['both email and phone', { email: 'a@example.com', phone: '0712345678', password }],
    ['neither', { password }],
    ['an empty password', { email: 'a@example.com', password: '' }],
    ['a password that is not text', { email: 'a@example.com', password: 12345678 }],
  ])('refuses a login with %s', async (_name, body) => {
    await login(body).expect(400);
    expect(attempts).toHaveLength(0);
  });
});

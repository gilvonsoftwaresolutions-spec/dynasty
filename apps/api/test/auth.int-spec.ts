import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { loadConfig, parseEvent } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_auth_${process.pid}`;
const password = 'correct horse';
const person = { accountType: 'rider', email: 'Jane@Example.com', phone: '0712345678', password };

describe('registration and login in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  let app: INestApplication;

  const all = async (table: string) => (await db.query(`SELECT * FROM ${table}`)).rows;

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0002_outbox_and_consumed_events',
      '0005_users_and_login_events',
      '0014_roles_and_permissions',
      // A login saves a refresh token (task 5).
      '0009_email_verification',
      '0011_password_reset',
      '0017_user_mfa',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp({ ...config, DATABASE_URL: address.href });
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(() =>
    db.query(
      'TRUNCATE idempotency_keys, refresh_tokens, verification_tokens, login_events, user_mfa, user_roles, users, outbox_events',
    ),
  );

  const register = (body: object) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const login = (body: object) =>
    request(app.getHttpServer()).post('/api/v1/auth/login').send(body);

  it('refuses bad input before anything is saved', async () => {
    for (const bad of [{ password: 'password\u0000' }, { accountType: 'admin' }]) {
      const reply = await register({ ...person, ...bad }).expect(400);
      expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await all('users')).toHaveLength(0);
  });

  const registerAs = (key: string, body: object = person) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', key)
      .send(body);

  it('makes one account for many copies of one registration', async () => {
    const key = randomUUID();
    const replies = await Promise.all(Array.from({ length: 4 }, () => registerAs(key)));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(replies.map((r) => r.body.user.id)).size).toBe(1);
    expect(await all('users')).toHaveLength(1);
    expect(await all('outbox_events')).toHaveLength(1);
    const changed = await registerAs(key, { ...person, password: 'another horse' }).expect(409);
    expect(changed.body.error.code).toBe('CONFLICT');
    const [stored] = await all('idempotency_keys');
    expect(JSON.stringify(stored)).not.toContain(password);
  });

  it('saves the account and the key together, or neither', async () => {
    // Makes saving the answer fail, after the account was written.
    await db.query(`
      CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
        AS 'BEGIN RAISE EXCEPTION ''stop''; END';
      CREATE TRIGGER refuse BEFORE UPDATE ON idempotency_keys
        FOR EACH ROW EXECUTE FUNCTION refuse();`);
    const key = randomUUID();
    try {
      await registerAs(key).expect(500);
      expect(await all('users')).toHaveLength(0);
      expect(await all('outbox_events')).toHaveLength(0);
    } finally {
      await db.query('DROP TRIGGER refuse ON idempotency_keys; DROP FUNCTION refuse();');
    }
    await registerAs(key).expect(200);
    expect(await all('users')).toHaveLength(1);
  });

  it('saves a hashed password and one valid user.registered event', async () => {
    const { body } = await register(person).expect(200);
    const [user] = await all('users');
    expect(user).toMatchObject({
      id: body.user.id,
      account_type: 'rider',
      email: 'jane@example.com',
      phone: '+254712345678',
      status: 'active',
    });
    expect(user.password_hash).toMatch(/^scrypt\$/);
    expect(user.password_hash).not.toContain(password);

    const [event, ...others] = await all('outbox_events');
    expect(others).toEqual([]);
    expect(event.payload).toEqual({ userId: user.id, accountType: 'rider' });
    expect(() =>
      parseEvent({
        ...event,
        occurredAt: event.occurred_at.toISOString(),
        correlationId: undefined,
      }),
    ).not.toThrow();
    expect(event.type).toBe('user.registered');
  });

  it.each([
    ['email', { accountType: 'customer', email: 'JANE@example.com', password }],
    ['phone', { accountType: 'customer', phone: '+254712345678', password }],
  ])('refuses a used %s with CONFLICT and saves nothing', async (field, again) => {
    await register(person).expect(200);
    const reply = await register(again).expect(409);
    expect(reply.body.error).toMatchObject({
      code: 'CONFLICT',
      details: { fields: { [field]: 'is already registered' } },
    });
    expect(await all('users')).toHaveLength(1);
    expect(await all('outbox_events')).toHaveLength(1);
  });

  it('creates one account when the same request arrives many times at once', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, () => register(person)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
    expect(await all('users')).toHaveLength(1);
    expect(await all('outbox_events')).toHaveLength(1);
  });

  it('logs in, and records each attempt without what was typed', async () => {
    await register(person).expect(200);
    await login({ phone: '0712345678', password }).set('User-Agent', 'test').expect(200);
    await login({ email: person.email, password: 'wrong password' }).expect(401);
    await login({ email: 'nobody@example.com', password }).expect(401);
    const { rows } = await db.query('SELECT * FROM login_events ORDER BY created_at');
    expect(rows.map((r) => r.outcome)).toEqual(['success', 'wrong_password', 'unknown_user']);
    expect(rows[0].user_agent).toBe('test');
    expect(rows[0].ip_address).toBeTruthy();
    expect(rows[2].user_id).toBeNull();
    expect(JSON.stringify(rows)).not.toContain('example.com');
  });

  it.each(['suspended', 'deleted'])('does not let a %s account log in', async (status) => {
    await register(person).expect(200);
    const wrong = await login({ email: person.email, password: 'wrong password' }).expect(401);
    await db.query('UPDATE users SET status = $1', [status]);
    const reply = await login({ email: person.email, password }).expect(401);
    expect(reply.body).toEqual(wrong.body);
  });
});

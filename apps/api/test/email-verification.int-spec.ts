import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InMemoryEmailSender } from '@dm/contracts';
import type { INestApplication } from '@nestjs/common';
import { loadConfig, parseEvent } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_email_${process.pid}`;
const email = 'jane@example.com';

describe('email verification in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const sender = new InMemoryEmailSender();
  let app: INestApplication;

  const all = async (sql: string) => (await db.query(sql)).rows;
  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const ask = () => post('email/verify-request', { email }).expect(200);
  const verify = (code: string) => post('email/verify', { email, code });
  const sentCode = () => /\b\d{8}\b/.exec(sender.sent.at(-1)!.text)![0];
  const otherThan = (code: string) => (code === '00000000' ? '11111111' : '00000000');
  /** As if the codes had been asked for earlier. */
  const age = (interval: string) =>
    db.query(`UPDATE verification_tokens SET created_at = created_at - interval '${interval}',
              expires_at = expires_at - interval '${interval}'`);
  const events = () => all(`SELECT * FROM outbox_events WHERE type = 'user.email_verified'`);

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0002_outbox_and_consumed_events',
      '0005_users_and_login_events',
      '0009_email_verification',
      '0014_roles_and_permissions',
      '0017_user_mfa',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp(
      {
        ...config,
        DATABASE_URL: address.href,
        // The limit per network address is tested in Module 01.
        RATE_LIMIT_DEFAULT: undefined,
        RATE_LIMIT_ROUTES: { 'POST /api/v1/auth/email/verify-request': false },
      },
      undefined,
      undefined,
      undefined,
      sender,
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(async () => {
    await db.query(
      'TRUNCATE verification_tokens, login_events, user_mfa, user_roles, users, outbox_events',
    );
    await post('register', { accountType: 'customer', email, password: 'correct horse' }).expect(
      200,
    );
    sender.sent.length = 0;
  });

  it('confirms the email once, with one event', async () => {
    await ask();
    const code = sentCode();
    await verify(code).expect(200);
    await verify(code).expect(400);

    const [user] = await all('SELECT * FROM users');
    expect(user.email_verified_at).toBeTruthy();
    const [event, ...others] = await events();
    expect(others).toEqual([]);
    expect(event.payload).toEqual({ userId: user.id });
    expect(() =>
      parseEvent({
        ...event,
        occurredAt: event.occurred_at.toISOString(),
        correlationId: undefined,
      }),
    ).not.toThrow();

    await age('2 minutes');
    await ask();
    expect(sender.sent).toHaveLength(1);
  });

  it('creates one event when the right code arrives many times at once', async () => {
    await ask();
    const code = sentCode();
    const replies = await Promise.all(Array.from({ length: 5 }, () => verify(code)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400, 400, 400, 400]);
    expect(await events()).toHaveLength(1);
  });

  it('refuses an expired code', async () => {
    await ask();
    await age('31 minutes');
    await verify(sentCode()).expect(400);
    expect(await events()).toHaveLength(0);
  });

  it('stops a code after five wrong tries, even when they arrive together', async () => {
    await ask();
    const code = sentCode();
    await Promise.all(Array.from({ length: 8 }, () => verify(otherThan(code)).expect(400)));
    expect((await all('SELECT attempts FROM verification_tokens'))[0].attempts).toBe(5);
    await verify(code).expect(400);
  });

  it('sends one email when asked many times at once', async () => {
    await Promise.all(Array.from({ length: 6 }, ask));
    expect(sender.sent).toHaveLength(1);
    expect(await all('SELECT * FROM verification_tokens')).toHaveLength(1);
  });

  it('replaces the old code, and sends at most five emails an hour', async () => {
    await ask();
    const first = sentCode();
    await age('2 minutes');
    await ask();
    expect(sender.sent).toHaveLength(2);
    if (first !== sentCode()) await verify(first).expect(400);
    for (let i = 0; i < 5; i++) {
      await age('2 minutes');
      await ask();
    }
    expect(sender.sent).toHaveLength(5);
    await age('1 hour');
    await ask();
    expect(sender.sent).toHaveLength(6);
    await verify(sentCode()).expect(200);
  });

  it.each(['suspended', 'deleted'])('gives a %s account nothing', async (status) => {
    await ask();
    const code = sentCode();
    await db.query('UPDATE users SET status = $1', [status]);
    await verify(code).expect(400);
    await age('2 minutes');
    await ask();
    expect(sender.sent).toHaveLength(1);
  });

  it('does not let a code confirm a changed email', async () => {
    await ask();
    const code = sentCode();
    await db.query(`UPDATE users SET email = 'new@example.com'`);
    await verify(code).expect(400);
    await post('email/verify', { email: 'new@example.com', code }).expect(400);
    expect(await events()).toHaveLength(0);
  });
});

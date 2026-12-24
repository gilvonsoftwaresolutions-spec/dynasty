import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InMemoryEmailSender, InMemorySmsSender } from '@dm/contracts';
import type { INestApplication } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_password_${process.pid}`;
const phone = '+254712345678';
const email = 'jane@example.com';
const current = 'correct horse';
const next = 'battery staple';

describe('password reset and change in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const mail = new InMemoryEmailSender();
  const texts = new InMemorySmsSender();
  let app: INestApplication;
  let userId: string;
  /** Stands in for task 5: which user and session the test request is signed in as. */
  let signedIn: { userId: string; roles: never[]; sessionId?: string } | null;

  const all = async (sql: string) => (await db.query(sql)).rows;
  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1/auth/${path}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const forgot = (to: object = { email }) => post('password/forgot', to).expect(200);
  const reset = (code: string, to: object = { email }, password = next) =>
    post('password/reset', { ...to, code, password });
  const change = () => post('password/change', { currentPassword: current, newPassword: next });
  const login = (password: string) => post('login', { email, password });
  const codeIn = (text: string) => /\b\d{8}\b/.exec(text)![0];
  const emailedCode = () => codeIn(mail.sent.at(-1)!.text);
  const otherThan = (code: string) => (code === '00000000' ? '11111111' : '00000000');
  /** As if the codes had been asked for earlier. */
  const age = (interval: string) =>
    db.query(`UPDATE verification_tokens SET created_at = created_at - interval '${interval}',
              expires_at = expires_at - interval '${interval}'`);
  const events = () => all(`SELECT * FROM outbox_events WHERE type = 'user.password_changed'`);
  const openSession = async (family: string, user = userId) => {
    await db.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 day')`,
      [user, family, randomUUID()],
    );
  };
  const openFamilies = async () =>
    (await all('SELECT family_id FROM refresh_tokens WHERE revoked_at IS NULL'))
      .map((row) => row.family_id as string)
      .sort();
  const register = async (body: object) =>
    (await post('register', { accountType: 'customer', password: current, ...body }).expect(200))
      .body.user.id as string;

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0002_outbox_and_consumed_events',
      '0005_users_and_login_events',
      '0009_email_verification',
      '0010_phone_verification',
      '0011_password_reset',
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
        RATE_LIMIT_ROUTES: { 'POST /api/v1/auth/password/forgot': false },
      },
      undefined,
      { resolve: async () => signedIn },
      undefined,
      mail,
      texts,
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
      'TRUNCATE refresh_tokens, verification_tokens, login_events, user_mfa, user_roles, users, outbox_events',
    );
    signedIn = null;
    userId = await register({ email, phone });
    mail.sent.length = 0;
    texts.sent.length = 0;
  });

  it('resets the password once, revoking every session of that user only', async () => {
    const other = await register({ email: 'other@example.com' });
    const theirs = randomUUID();
    await openSession(theirs, other);
    await openSession(randomUUID());
    await openSession(randomUUID());

    await forgot();
    const code = emailedCode();
    await reset(code).expect(200);
    await reset(code, { email }, 'another password').expect(400);

    // Checked before the logins below, which start a new session.
    expect(await openFamilies()).toEqual([theirs]);
    await login(current).expect(401);
    await login(next).expect(200);
    const [event, ...others] = await events();
    expect(others).toEqual([]);
    expect(event.payload).toEqual({ userId });
  });

  it('resets by SMS, and a code works only where it was sent', async () => {
    await forgot({ phone });
    const code = codeIn(texts.sent[0]!.text);
    await reset(code, { email }).expect(400);
    await reset(code, { phone }).expect(200);
    await login(next).expect(200);
  });

  it('creates one event when the right code arrives many times at once', async () => {
    await forgot();
    const code = emailedCode();
    const replies = await Promise.all(Array.from({ length: 5 }, () => reset(code)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400, 400, 400, 400]);
    expect(await events()).toHaveLength(1);
  });

  it('sends nothing for an unknown email or number', async () => {
    await forgot({ email: 'nobody@example.com' });
    await forgot({ phone: '+254700000000' });
    expect([...mail.sent, ...texts.sent]).toEqual([]);
    expect(await all('SELECT * FROM verification_tokens')).toEqual([]);
  });

  it('refuses a wrong, expired or worn out code', async () => {
    await forgot();
    let code = emailedCode();
    await age('31 minutes');
    await reset(code).expect(400);

    await forgot();
    code = emailedCode();
    for (let i = 0; i < 5; i++) await reset(otherThan(code)).expect(400);
    await reset(code).expect(400);
    await login(current).expect(200);
    expect(await events()).toEqual([]);
  });

  it('sends one code at a time, and at most five an hour', async () => {
    await Promise.all(Array.from({ length: 4 }, () => forgot()));
    expect(mail.sent).toHaveLength(1);
    for (let i = 0; i < 6; i++) {
      await age('2 minutes');
      await forgot();
    }
    expect(mail.sent).toHaveLength(5);
  });

  it('keeps reset codes and verification codes apart', async () => {
    await post('email/verify-request', { email }).expect(200);
    const verification = emailedCode();
    await reset(verification).expect(400);
    await forgot();
    const resetCode = emailedCode();
    await post('email/verify', { email, code: resetCode }).expect(400);
    await post('email/verify', { email, code: verification }).expect(200);
    await reset(resetCode).expect(200);
  });

  it.each(['suspended', 'deleted'])('gives a %s account nothing', async (status) => {
    await forgot();
    const code = emailedCode();
    await db.query('UPDATE users SET status = $1', [status]);
    await reset(code).expect(400);
    await age('2 minutes');
    await forgot();
    expect(mail.sent).toHaveLength(1);
    signedIn = { userId, roles: [] };
    await change().expect(401);
    expect(await events()).toEqual([]);
  });

  it('changes the password, keeping only the calling session', async () => {
    const mine = randomUUID();
    const other = await register({ email: 'other@example.com' });
    const theirs = randomUUID();
    await openSession(theirs, other);
    await openSession(mine);
    await openSession(randomUUID());
    await forgot();
    const pendingCode = emailedCode();

    signedIn = { userId, roles: [], sessionId: mine };
    await change().expect(200);

    expect(await openFamilies()).toEqual([mine, theirs].sort());
    // A code asked for before the change no longer works.
    await reset(pendingCode, { email }, 'another password').expect(400);
    await login(current).expect(401);
    await login(next).expect(200);
    expect(await events()).toHaveLength(1);
  });

  it('revokes every session when the calling one is not known', async () => {
    await openSession(randomUUID());
    signedIn = { userId, roles: [] };
    await change().expect(200);
    expect(await openFamilies()).toEqual([]);
  });

  it('changes once when the same request arrives many times at once', async () => {
    signedIn = { userId, roles: [] };
    const replies = await Promise.all(Array.from({ length: 4 }, () => change()));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400, 400, 400]);
    expect(await events()).toHaveLength(1);
  });

  it('saves nothing if the sessions cannot be revoked', async () => {
    signedIn = { userId, roles: [] };
    await db.query('ALTER TABLE refresh_tokens RENAME TO hidden_tokens');
    try {
      await change().expect(500);
    } finally {
      await db.query('ALTER TABLE hidden_tokens RENAME TO refresh_tokens');
    }
    await login(current).expect(200);
    expect(await events()).toEqual([]);
  });
});

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createFirstAdmin } from '@dm/m01-identity-access';
import { loadConfig } from '@dm/platform';
import { InMemoryEmailSender } from '@dm/contracts';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { appCode } from './second-factor.js';

// Task 8. Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The application is built as in production: real tokens and the real permission check.
const config = loadConfig();
const schema = `test_mfa_${process.pid}`;
const password = 'correct horse';
const adminEmail = 'admin@example.com';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}
interface Enrolment {
  secret: string;
  otpauthUrl: string;
  recoveryCodes: string[];
}

describe('second sign-in factor for staff', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const address = new URL(config.DATABASE_URL);
  address.searchParams.set('options', `-c search_path=${schema}`);
  let app: INestApplication;

  const all = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;
  const row = async () => (await all('SELECT * FROM user_mfa'))[0];
  const api = (method: 'get' | 'post' | 'delete', path: string, token?: string) => {
    const call = request(app.getHttpServer())[method](`/api/v1${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const login = async (email = adminEmail) =>
    (await api('post', '/auth/login').send({ email, password }).expect(200)).body as Tokens;
  const enrol = (tokens: Tokens) => api('post', '/auth/mfa/enrol', tokens.accessToken);
  const verify = (tokens: Tokens, code: string) =>
    api('post', '/auth/mfa/verify', tokens.accessToken).send({ code });
  const staffAddress = (tokens: Tokens) => api('get', '/admin/staff', tokens.accessToken);
  /** A code that is certainly not one of the three accepted now. */
  const wrongCode = (secret: string) => {
    const good = [-2, -1, 0, 1, 2].map((offset) => appCode(secret, offset));
    return ['000000', '111111', '222222', '333333', '444444', '555555'].find(
      (code) => !good.includes(code),
    )!;
  };
  /** Signs in, sets the factor up and gives it. */
  const setUp = async () => {
    const tokens = await login();
    const enrolment = (await enrol(tokens).expect(200)).body as Enrolment;
    await verify(tokens, appCode(enrolment.secret, -1)).expect(200);
    return { tokens, ...enrolment };
  };

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0002_outbox_and_consumed_events',
      '0005_users_and_login_events',
      '0006_service_catalogue',
      '0009_email_verification',
      '0011_password_reset',
      '0012_refresh_token_family',
      '0014_roles_and_permissions',
      '0015_device_tokens',
      '0017_user_mfa',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    app = await createApp(
      { ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined },
      undefined,
      undefined,
      undefined,
      new InMemoryEmailSender(),
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(async () => {
    await db.query(`TRUNCATE idempotency_keys, device_tokens, refresh_tokens, verification_tokens, login_events,
      user_mfa, user_roles, users, outbox_events`);
    expect(await createFirstAdmin(address.href, { email: adminEmail, password })).toBe('created');
  });

  it('refuses a staff session without the second factor, saying what to do', async () => {
    const tokens = await login();
    for (const [method, path] of [
      ['get', '/admin/staff'],
      ['get', '/admin/services'], // Module 05
      ['get', '/admin/notification-templates'], // Module 16
      ['get', '/me'],
      ['get', '/me/sessions'],
      ['delete', '/me/sessions?others=true'],
      ['post', '/auth/password/change'],
      ['post', '/files'], // Module 22
    ] as const) {
      const reply = await api(method, path, tokens.accessToken);
      expect(reply.status, path).toBe(403);
      expect(reply.body.error, path).toMatchObject({
        code: 'FORBIDDEN',
        details: { secondFactor: 'enrol' },
      });
    }
    const { secret } = (await enrol(tokens).expect(200)).body as Enrolment;
    // Enrolling alone gives nothing.
    await staffAddress(tokens).expect(403);
    await verify(tokens, appCode(secret)).expect(200);
    await staffAddress(tokens).expect(200);
    await api('get', '/me', tokens.accessToken).expect(200);
    await api('get', '/admin/services', tokens.accessToken).expect(200);
  });

  it('asks again for each new sign-in, and keeps it through a renewal', async () => {
    const first = await setUp();
    const second = await login();
    const reply = await staffAddress(second).expect(403);
    expect(reply.body.error.details).toEqual({ secondFactor: 'verify' });
    await verify(second, appCode(first.secret)).expect(200);
    await staffAddress(second).expect(200);

    const renewed = (
      await api('post', '/auth/refresh')
        .send({ refreshToken: first.tokens.refreshToken }) // secret-scan: allow (no value here)
        .expect(200)
    ).body as Tokens;
    await staffAddress(renewed).expect(200);
  });

  it('lets a staff session without the factor sign out', async () => {
    const tokens = await login();
    await api('post', '/auth/logout', tokens.accessToken).expect(200);
    await enrol(tokens).expect(401);
  });

  it.each(['ops', 'finance', 'support'])('is mandatory for %s too', async (role) => {
    await all('UPDATE user_roles SET role_code = $1', [role]);
    const tokens = await login();
    await api('get', '/me', tokens.accessToken).expect(403);
    const { secret } = (await enrol(tokens).expect(200)).body as Enrolment;
    await verify(tokens, appCode(secret)).expect(200);
    await api('get', '/me', tokens.accessToken).expect(200);
  });

  it('is not for anyone who is not staff', async () => {
    await api('post', '/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send({ accountType: 'customer', email: 'c@example.com', password })
      .expect(200);
    const tokens = await login('c@example.com');
    await api('get', '/me', tokens.accessToken).expect(200);
    await enrol(tokens).expect(403);
    await verify(tokens, '123456').expect(403);
    expect(await all('SELECT * FROM user_mfa')).toEqual([]);
  });

  it('refuses someone who is not signed in', async () => {
    await api('post', '/auth/mfa/enrol').expect(401);
    await api('post', '/auth/mfa/verify').send({ code: '123456' }).expect(401);
  });

  it('gives the same answer to a repeated enrolment, and saves nothing readable', async () => {
    const tokens = await login();
    const first = (await enrol(tokens).expect(200)).body as Enrolment;
    const saved = await row();
    expect((await enrol(tokens).expect(200)).body).toEqual(first);
    expect(await row()).toEqual(saved);
    expect(first.otpauthUrl).toContain(`secret=${first.secret}`);
    expect(first.otpauthUrl).toContain('admin%40example.com');
    expect(first.recoveryCodes).toHaveLength(10);
    const text = JSON.stringify(saved);
    expect(text).not.toContain(first.secret);
    for (const code of first.recoveryCodes) {
      expect(text).not.toContain(code.replace('-', ''));
    }
    expect(await all('SELECT * FROM idempotency_keys')).toEqual([]);
  });

  it('makes one row when enrolment arrives several times at once', async () => {
    const tokens = await login();
    const replies = await Promise.all(Array.from({ length: 5 }, () => enrol(tokens)));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(replies.map((r) => r.body.secret)).size).toBe(1);
    expect(await all('SELECT * FROM user_mfa')).toHaveLength(1);
  });

  it('gives another session a new secret, and lets only that one confirm it', async () => {
    const early = await login();
    const late = await login();
    const first = (await enrol(early).expect(200)).body as Enrolment;
    const second = (await enrol(late).expect(200)).body as Enrolment;
    expect(second.secret).not.toBe(first.secret);
    expect((await verify(early, appCode(second.secret)).expect(409)).body.error.code).toBe(
      'INVALID_STATE',
    );
    await verify(late, appCode(second.secret)).expect(200);
  });

  it('cannot be enrolled again once set up', async () => {
    const { tokens } = await setUp();
    const saved = await row();
    for (const session of [tokens, await login()]) {
      expect((await enrol(session).expect(409)).body.error.code).toBe('CONFLICT');
    }
    expect(await row()).toEqual(saved);
  });

  it('cannot be verified before enrolment, or confirmed with a recovery code', async () => {
    const tokens = await login();
    await verify(tokens, '123456').expect(409);
    const { recoveryCodes } = (await enrol(tokens).expect(200)).body as Enrolment;
    await verify(tokens, recoveryCodes[0]!).expect(400);
    await staffAddress(tokens).expect(403);
    expect((await row()).recovery_code_hashes).toHaveLength(10);
  });

  it('accepts a code from the app once', async () => {
    const { secret } = await setUp();
    const code = appCode(secret);
    await verify(await login(), code).expect(200);
    const again = await login();
    expect((await verify(again, code).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    await staffAddress(again).expect(403);
  });

  it('accepts each recovery code once', async () => {
    const { recoveryCodes } = await setUp();
    const first = await login();
    // Typed in small letters and without the dash.
    const typed = recoveryCodes[0]!.toLowerCase().replace('-', '');
    expect((await verify(first, typed).expect(200)).body).toEqual({
      verified: true,
      recoveryCodesLeft: 9,
    });
    await staffAddress(first).expect(200);
    // The same request again: the same answer, and nothing more is used.
    expect((await verify(first, typed).expect(200)).body.recoveryCodesLeft).toBe(9);

    const second = await login();
    await verify(second, recoveryCodes[0]!).expect(400);
    await staffAddress(second).expect(403);
    expect((await verify(second, recoveryCodes[1]!).expect(200)).body.recoveryCodesLeft).toBe(8);
  });

  it('spends a recovery code on one session when two send it at once', async () => {
    const { recoveryCodes } = await setUp();
    const sessions = [await login(), await login()];
    const replies = await Promise.all(sessions.map((s) => verify(s, recoveryCodes[0]!)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await row()).recovery_code_hashes).toHaveLength(9);
  });

  it('locks after five wrong codes, also for the right one, then opens again', async () => {
    const { secret, recoveryCodes } = await setUp();
    const tokens = await login();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await verify(tokens, wrongCode(secret)).expect(400);
    }
    expect((await verify(tokens, wrongCode(secret)).expect(409)).body.error.message).toMatch(
      /Too many wrong codes/,
    );
    await verify(tokens, appCode(secret)).expect(409);
    await verify(await login(), recoveryCodes[0]!).expect(409);
    await staffAddress(tokens).expect(403);

    await all(`UPDATE user_mfa SET locked_until = now() - interval '1 second'`);
    await verify(tokens, appCode(secret)).expect(200);
    expect(await row()).toMatchObject({ failed_attempts: 0, locked_until: null });
  });

  it.each([
    ['nothing', {}],
    ['a number', { code: 123456 }],
    ['five digits', { code: '12345' }],
    ['seven digits', { code: '1234567' }],
    ['words', { code: 'letmein' }],
    ['a very long text', { code: '1'.repeat(500) }],
    ['another field', { code: '123456', userId: randomUUID() }],
  ])('refuses verification with %s', async (_name, body) => {
    const tokens = await login();
    await enrol(tokens).expect(200);
    const saved = await row();
    const reply = await api('post', '/auth/mfa/verify', tokens.accessToken).send(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(await row()).toEqual(saved);
  });

  it('refuses enrolment with something in the body', async () => {
    const tokens = await login();
    await enrol(tokens).send({ secret: 'MINE' }).expect(400);
    expect(await all('SELECT * FROM user_mfa')).toEqual([]);
  });

  it('forgets sessions that have ended', async () => {
    const { tokens, secret } = await setUp();
    await api('post', '/auth/logout', tokens.accessToken).expect(200);
    await verify(await login(), appCode(secret)).expect(200);
    expect((await row()).verified_sessions).toHaveLength(1);
  });
});

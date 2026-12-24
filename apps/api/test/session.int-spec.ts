import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { passSecondFactor } from './second-factor.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The application is built as in production: no stand-in for who is calling.
const config = loadConfig();
const schema = `test_session_${process.pid}`;
const email = 'jane@example.com';
const password = 'correct horse';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

describe('access and refresh tokens in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  let app: INestApplication;
  let userId: string;

  const all = async (sql: string) => (await db.query(sql)).rows;
  const rows = () => all('SELECT * FROM refresh_tokens ORDER BY created_at');
  const live = () => all('SELECT * FROM refresh_tokens WHERE revoked_at IS NULL');
  const post = (path: string) =>
    request(app.getHttpServer()).post(`/api/v1/auth/${path}`).set('Idempotency-Key', randomUUID());
  const login = async () =>
    (await post('login').send({ email, password }).expect(200)).body as Tokens;
  const refresh = ({ refreshToken }: Tokens) => post('refresh').send({ refreshToken });
  const renew = async (tokens: Tokens) => (await refresh(tokens).expect(200)).body as Tokens;
  const logout = ({ accessToken, refreshToken }: Tokens) =>
    post('logout').set('Authorization', `Bearer ${accessToken}`).send({ refreshToken });
  /** Password change needs a signed-in user, so it shows whether an access token works. */
  const change = (tokens: Tokens, currentPassword = 'not the password') =>
    post('password/change')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ currentPassword, newPassword: 'battery staple' });
  const accessWorks = async (tokens: Tokens) => {
    const reply = await change(tokens);
    // Signed in but wrong password is 400. Not signed in is 401.
    expect([400, 401]).toContain(reply.status);
    return reply.status === 400;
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
      '0017_user_mfa',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp({ ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined });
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
    const reply = await post('register')
      .send({ accountType: 'customer', email, password })
      .expect(200);
    userId = reply.body.user.id as string;
  });

  it('saves one hashed, expiring token at login', async () => {
    const tokens = await login();
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect(row.user_id).toBe(userId);
    expect(row.token_hash).toBe(createHash('sha256').update(tokens.refreshToken).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(tokens.refreshToken);
    const days = (row.expires_at.getTime() - row.created_at.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(30, 3);
    expect(await accessWorks(tokens)).toBe(true);
  });

  it('rotates: a new token of the same family replaces the old one', async () => {
    const first = await login();
    const second = await renew(first);
    const third = await renew(second);
    const saved = await rows();
    expect(saved).toHaveLength(3);
    expect(new Set(saved.map((row) => row.family_id)).size).toBe(1);
    expect(await live()).toHaveLength(1);
    expect(await accessWorks(third)).toBe(true);
  });

  it('ends the whole family when a rotated token is used again, and only that family', async () => {
    const stolen = await login();
    const elsewhere = await login();
    const current = await renew(await renew(stolen));

    const reuse = await refresh(stolen).expect(401);
    expect(reuse.body.error.code).toBe('NOT_SIGNED_IN');
    await refresh(current).expect(401);
    expect(await accessWorks(current)).toBe(false);
    expect(await live()).toHaveLength(1);
    expect(await accessWorks(elsewhere)).toBe(true);
    await renew(elsewhere);
  });

  it('treats the same refresh sent twice at once as reuse', async () => {
    const tokens = await login();
    const replies = await Promise.all(Array.from({ length: 5 }, () => refresh(tokens)));
    expect(replies.map((r) => r.status).sort()).toEqual([200, 401, 401, 401, 401]);
    // One replacement was made, and the reuse ended it.
    expect(await rows()).toHaveLength(2);
    expect(await live()).toEqual([]);
  });

  it('refuses an expired refresh token, and its access token', async () => {
    const tokens = await login();
    await db.query(`UPDATE refresh_tokens SET expires_at = now() - interval '1 second'`);
    await refresh(tokens).expect(401);
    expect(await accessWorks(tokens)).toBe(false);
    expect(await rows()).toHaveLength(1);
  });

  it('refuses an expired access token, which a refresh then replaces', async () => {
    const tokens = await login();
    const later = Date.now() + 16 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      expect(await accessWorks(tokens)).toBe(false);
      expect(await accessWorks(await renew(tokens))).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  it('logs out one session, once', async () => {
    const mine = await login();
    const other = await login();
    const current = await renew(mine);
    await logout(current).expect(200);
    await logout(current).expect(401);
    await refresh(current).expect(401);
    expect(await live()).toHaveLength(1);
    expect(await rows()).toHaveLength(3);
    await renew(other);
  });

  it('leaves nothing usable when logout and refresh arrive together', async () => {
    for (let i = 0; i < 5; i++) {
      const tokens = await login();
      await Promise.all([logout(tokens), refresh(tokens)]);
      // Whichever came first, the family is over.
      expect(await live()).toEqual([]);
    }
  });

  it.each(['suspended', 'deleted'])('gives a %s account nothing', async (status) => {
    const tokens = await login();
    await db.query('UPDATE users SET status = $1', [status]);
    await refresh(tokens).expect(401);
    expect(await accessWorks(tokens)).toBe(false);
    await logout(tokens).expect(401);
    expect(await rows()).toHaveLength(1);
  });

  it('keeps the calling session, and ends the others, on a password change', async () => {
    const mine = await login();
    const other = await login();
    await change(mine, password).expect(200);
    await refresh(other).expect(401);
    expect(await accessWorks(other)).toBe(false);
    await renew(mine);
  });

  it('works for the other modules, with the roles of the account', async () => {
    const tokens = await login();
    const services = (given?: Tokens) => {
      const call = request(app.getHttpServer()).get('/api/v1/admin/services');
      return given ? call.set('Authorization', `Bearer ${given.accessToken}`) : call;
    };
    await services().expect(401);
    await services(tokens).expect(403);
    await db.query(`INSERT INTO user_roles (user_id, role_code) VALUES ($1, 'admin')`, [userId]);
    // A staff role counts only with the second factor.
    await services(tokens).expect(403);
    await passSecondFactor(app, tokens.accessToken);
    await services(tokens).expect(200);
  });

  it('saves nothing when a rotation cannot be completed', async () => {
    const tokens = await login();
    await db.query(`ALTER TABLE refresh_tokens ADD CONSTRAINT no_new_rows CHECK (false) NOT VALID`);
    try {
      await refresh(tokens).expect(500);
    } finally {
      await db.query('ALTER TABLE refresh_tokens DROP CONSTRAINT no_new_rows');
    }
    // The old token was not used up.
    await renew(tokens);
  });
});

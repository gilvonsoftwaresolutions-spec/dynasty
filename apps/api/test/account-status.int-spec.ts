import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDeviceDirectory, markAccountDeleted } from '@dm/m01-identity-access';
import { createPool, inTransaction, loadConfig } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { passSecondFactor } from './second-factor.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_account_status_${process.pid}`;
const password = 'correct horse';
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const db = new pg.Client({ connectionString: config.DATABASE_URL });
const all = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;

let app: INestApplication;
let pool: ReturnType<typeof createPool>;
let directory: ReturnType<typeof createDeviceDirectory>;

beforeAll(async () => {
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path = ${schema}`);
  for (const name of [
    '0004_idempotency_keys',
    '0002_outbox_and_consumed_events',
    '0005_users_and_login_events',
    '0009_email_verification',
    '0011_password_reset',
    '0012_refresh_token_family',
    '0014_roles_and_permissions',
    '0015_device_tokens',
    '0017_user_mfa',
    '0018_audit_and_activity_log',
    '0019_account_status',
  ]) {
    const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
    await db.query(readFileSync(file, 'utf8'));
  }
  app = await createApp({ ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined });
  await app.init();
  pool = createPool(address.href);
  directory = createDeviceDirectory(address.href);
});
afterAll(async () => {
  await app?.close();
  await pool?.end();
  await directory?.close();
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});
// The logs refuse TRUNCATE, so tests read the rows of their own new users only.
beforeEach(() =>
  db.query(`TRUNCATE idempotency_keys, device_tokens, refresh_tokens, verification_tokens,
    login_events, user_mfa, user_roles, users, outbox_events`),
);

type Verb = 'get' | 'post' | 'put';
const api = (verb: Verb, path: string, token?: string) => {
  const call = request(app.getHttpServer())[verb](`/api/v1${path}`);
  return token ? call.set('Authorization', `Bearer ${token}`) : call;
};

async function register(email: string): Promise<string> {
  const { body } = await api('post', '/auth/register')
    .set('Idempotency-Key', randomUUID())
    .send({ accountType: 'customer', email, password })
    .expect(200);
  return body.user.id;
}

const login = (email: string) => api('post', '/auth/login').send({ email, password });

async function signIn(email: string) {
  const { body } = await login(email).expect(200);
  return { access: body.accessToken as string, refresh: body.refreshToken as string };
}

/** A signed-in staff member with this role, who has given the second factor. */
async function staff(role: string, { secondFactor = true } = {}) {
  const email = `${role}-${randomUUID()}@example.com`;
  const id = await register(email);
  await db.query('DELETE FROM user_roles WHERE user_id = $1', [id]);
  await db.query('INSERT INTO user_roles (user_id, role_code) VALUES ($1, $2)', [id, role]);
  const { access } = await signIn(email);
  if (secondFactor) await passSecondFactor(app, access);
  return { id, access };
}

async function customer() {
  const email = `customer-${randomUUID()}@example.com`;
  return { id: await register(email), email };
}

const change = (
  action: 'suspend' | 'reactivate',
  userId: string,
  token?: string,
  body: object = { reason: 'Fraud report' },
) => api('post', `/admin/users/${userId}/${action}`, token).send(body);

const me = (token: string) => api('get', '/me', token);
const refresh = (refreshToken: string) => api('post', '/auth/refresh').send({ refreshToken });
const statusOf = async (id: string) =>
  (await all('SELECT status FROM users WHERE id = $1', [id]))[0]!.status;
const audit = (id: string) =>
  all(
    `SELECT actor_id, action, before, after FROM audit_log
      WHERE entity_type = 'user' AND entity_id = $1 ORDER BY occurred_at`,
    [id],
  );
const events = async (type: string) =>
  (await all('SELECT payload FROM outbox_events WHERE type = $1 ORDER BY seq', [type])).map(
    (row) => row.payload,
  );
const liveTokens = async (id: string) =>
  (await all('SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL', [id]))
    .length;

describe('suspend', () => {
  it('ends every session at once and audits the actor and reason', async () => {
    const admin = await staff('admin');
    const user = await customer();
    const phone = await signIn(user.email);
    const tablet = await signIn(user.email);
    await api('put', '/me/devices', phone.access).send({ token: 'device-1' }).expect(200);

    const { body } = await change('suspend', user.id, admin.access).expect(200);
    expect(body).toEqual({ user: { id: user.id, status: 'suspended' } });

    for (const session of [phone, tablet]) {
      await me(session.access).expect(401);
      await refresh(session.refresh).expect(401);
    }
    expect(await liveTokens(user.id)).toBe(0);
    expect(await directory.tokensFor(user.id)).toEqual([]);
    await me(admin.access).expect(200);

    expect(await audit(user.id)).toEqual([
      {
        actor_id: admin.id,
        action: 'user.suspended',
        before: { status: 'active' },
        after: { status: 'suspended', reason: 'Fraud report' },
      },
    ]);
    expect(await events('user.suspended')).toEqual([{ userId: user.id, changedBy: admin.id }]);
    expect(await events('session.revoked')).toHaveLength(2);

    const refused = await login(user.email).expect(401);
    const unknown = await login('nobody@example.com').expect(401);
    expect(refused.body).toEqual(unknown.body);
  });

  it('does nothing extra when sent again, also at the same moment', async () => {
    const admin = await staff('admin');
    const user = await customer();
    await signIn(user.email);
    const answers = await Promise.all(
      [1, 2, 3].map(() => change('suspend', user.id, admin.access).expect(200)),
    );
    const again = await change('suspend', user.id, admin.access, { reason: 'Other' }).expect(200);
    for (const answer of answers) expect(answer.body).toEqual(again.body);
    expect(await audit(user.id)).toHaveLength(1);
    expect(await events('user.suspended')).toHaveLength(1);
    expect(await events('session.revoked')).toHaveLength(1);
  });

  it('leaves no session behind when a login happens at the same moment', async () => {
    const admin = await staff('admin');
    const user = await customer();
    await Promise.all([
      login(user.email),
      login(user.email),
      change('suspend', user.id, admin.access).expect(200),
      login(user.email),
    ]);
    expect(await liveTokens(user.id)).toBe(0);
  });

  it('saves nothing if the audit entry cannot be written', async () => {
    const admin = await staff('admin');
    const user = await customer();
    const session = await signIn(user.email);
    await db.query(`ALTER TABLE audit_log ADD CONSTRAINT audit_log_test_fail
      CHECK (action <> 'user.suspended') NOT VALID`);
    try {
      await change('suspend', user.id, admin.access).expect(500);
    } finally {
      await db.query('ALTER TABLE audit_log DROP CONSTRAINT audit_log_test_fail');
    }
    expect(await statusOf(user.id)).toBe('active');
    expect(await events('user.suspended')).toEqual([]);
    await me(session.access).expect(200);
  });
});

describe('reactivate', () => {
  it('allows a new login, but old sessions stay ended', async () => {
    const ops = await staff('ops');
    const user = await customer();
    const old = await signIn(user.email);
    await change('suspend', user.id, ops.access).expect(200);

    const { body } = await change('reactivate', user.id, ops.access, { reason: 'Cleared' }).expect(
      200,
    );
    expect(body.user.status).toBe('active');
    await change('reactivate', user.id, ops.access).expect(200);

    await me(old.access).expect(401);
    await refresh(old.refresh).expect(401);
    await me((await signIn(user.email)).access).expect(200);
    expect(await events('user.reactivated')).toEqual([{ userId: user.id, changedBy: ops.id }]);
    const entries = await audit(user.id);
    expect(entries.map((entry) => entry.action)).toEqual(['user.suspended', 'user.reactivated']);
    expect(entries[1]).toMatchObject({
      actor_id: ops.id,
      after: { status: 'active', reason: 'Cleared' },
    });
  });

  it('changes nothing for an account that is already active', async () => {
    const admin = await staff('admin');
    const user = await customer();
    const session = await signIn(user.email);
    await change('reactivate', user.id, admin.access).expect(200);
    await me(session.access).expect(200);
    expect(await audit(user.id)).toEqual([]);
    expect(await events('user.reactivated')).toEqual([]);
  });
});

describe('POST /me/deactivate', () => {
  const deactivate = (token?: string) => api('post', '/me/deactivate', token);

  it('switches off only the caller, ends all sessions, and staff can undo it', async () => {
    const admin = await staff('admin');
    const user = await customer();
    const other = await customer();
    const otherSession = await signIn(other.email);
    const first = await signIn(user.email);
    const second = await signIn(user.email);

    const { body } = await deactivate(first.access).expect(200);
    expect(body).toEqual({ user: { id: user.id, status: 'deactivated' } });
    for (const session of [first, second]) {
      await me(session.access).expect(401);
      await refresh(session.refresh).expect(401);
    }
    await me(otherSession.access).expect(200);
    await deactivate(first.access).expect(401);
    await login(user.email).expect(401);
    const attempts = await all(
      'SELECT outcome FROM login_events WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [user.id],
    );
    expect(attempts).toEqual([{ outcome: 'account_deactivated' }]);
    expect(await audit(user.id)).toEqual([
      {
        actor_id: user.id,
        action: 'user.deactivated',
        before: { status: 'active' },
        after: { status: 'deactivated' },
      },
    ]);
    expect(await events('user.suspended')).toEqual([]);

    await change('reactivate', user.id, admin.access).expect(200);
    await signIn(user.email);
  });

  it('can be followed by a suspension', async () => {
    const admin = await staff('admin');
    const user = await customer();
    await deactivate((await signIn(user.email)).access).expect(200);
    await change('suspend', user.id, admin.access).expect(200);
    expect(await statusOf(user.id)).toBe('suspended');
  });

  it('refuses nobody signed in, and fields it does not take', async () => {
    await deactivate().expect(401);
    const user = await customer();
    const { access } = await signIn(user.email);
    await deactivate(access).send({ userId: randomUUID() }).expect(400);
    expect(await statusOf(user.id)).toBe('active');
  });
});

describe('soft delete', () => {
  const softDelete = (userId: string) =>
    inTransaction(pool, (tx) => markAccountDeleted(tx, { userId, actorId: userId }));

  it('ends sessions, is done once, and cannot be undone by these addresses', async () => {
    const admin = await staff('admin');
    const user = await customer();
    const session = await signIn(user.email);

    expect(await softDelete(user.id)).toBe('deleted');
    expect(await softDelete(user.id)).toBe('deleted');
    await me(session.access).expect(401);
    await login(user.email).expect(401);
    for (const action of ['suspend', 'reactivate'] as const) {
      const { body } = await change(action, user.id, admin.access).expect(409);
      expect(body.error.code).toBe('INVALID_STATE');
    }
    const rows = await all('SELECT deleted_at, email FROM users WHERE id = $1', [user.id]);
    expect(rows[0]).toMatchObject({ email: user.email });
    expect(rows[0]!.deleted_at).toBeInstanceOf(Date);
    expect((await audit(user.id)).map((entry) => entry.action)).toEqual(['user.deleted']);
    expect(await softDelete(randomUUID())).toBeUndefined();
  });

  it('is undone with the transaction of the caller', async () => {
    const user = await customer();
    await expect(
      inTransaction(pool, async (tx) => {
        await markAccountDeleted(tx, { userId: user.id, actorId: user.id });
        throw new Error('later step failed');
      }),
    ).rejects.toThrow('later step failed');
    expect(await statusOf(user.id)).toBe('active');
    expect(await audit(user.id)).toEqual([]);
  });
});

describe('who may, and what is accepted', () => {
  it('refuses everyone but admin and ops', async () => {
    const user = await customer();
    const self = await signIn(user.email);
    for (const action of ['suspend', 'reactivate'] as const) {
      await change(action, user.id).expect(401);
      await change(action, user.id, self.access).expect(403);
      for (const role of ['finance', 'support']) {
        await change(action, user.id, (await staff(role)).access).expect(403);
      }
      const noCode = await staff('admin', { secondFactor: false });
      await change(action, user.id, noCode.access).expect(403);
    }
    expect(await statusOf(user.id)).toBe('active');
    expect(await audit(user.id)).toEqual([]);
  });

  it.each(['suspend', 'reactivate'] as const)('%s refuses bad input', async (action) => {
    const admin = await staff('admin');
    const user = await customer();
    for (const body of [
      {},
      { reason: '' },
      { reason: '   ' },
      { reason: 'a'.repeat(501) },
      { reason: 7 },
      { reason: 'a\u0000b' },
      { reason: 'ok', status: 'deleted' },
    ]) {
      const answer = await change(action, user.id, admin.access, body).expect(400);
      expect(answer.body.error.code).toBe('VALIDATION_FAILED');
    }
    await change(action, 'not-an-id', admin.access).expect(400);
    await change(action, randomUUID(), admin.access).expect(404);
    expect(await audit(user.id)).toEqual([]);
  });
});

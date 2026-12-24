import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InMemoryPushSender } from '@dm/contracts';
import { createDeviceDirectory, type DeviceDirectory } from '@dm/m01-identity-access';
import { loadConfig } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_devices_${process.pid}`;
const password = 'correct horse';
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const db = new pg.Client({ connectionString: config.DATABASE_URL });
const all = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;

let app: INestApplication;
let directory: DeviceDirectory & { close(): Promise<void> };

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
  ]) {
    const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
    await db.query(readFileSync(file, 'utf8'));
  }
  app = await createApp({ ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined });
  await app.init();
  directory = createDeviceDirectory(address.href);
});
afterAll(async () => {
  await app?.close();
  await directory?.close();
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});
beforeEach(() =>
  db.query(`TRUNCATE idempotency_keys, device_tokens, refresh_tokens, verification_tokens,
    login_events, user_mfa, user_roles, users, outbox_events`),
);

type Verb = 'get' | 'post' | 'put' | 'delete';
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

async function signIn(email: string) {
  const { body } = await api('post', '/auth/login').send({ email, password }).expect(200);
  const access = body.accessToken as string;
  const list = await api('get', '/me/sessions', access).expect(200);
  const current = list.body.data.find((s: { current: boolean }) => s.current);
  return { access, refresh: body.refreshToken as string, id: current.id as string };
}

const putDevice = (access: string, token: string) =>
  api('put', '/me/devices', access).send({ token }).expect(200);
const refresh = (refreshToken: string) => api('post', '/auth/refresh').send({ refreshToken });
const endSessions = (access: string | undefined, query: string) =>
  api('delete', `/me/sessions${query}`, access);
const revokedEvents = async () =>
  (await all(`SELECT payload FROM outbox_events WHERE type = 'session.revoked' ORDER BY seq`)).map(
    (row) => row.payload,
  );

/** What Module 16 does: ask for the devices just before sending. */
async function pushedTo(userId: string): Promise<string[]> {
  const push = new InMemoryPushSender();
  const tokens = await directory.tokensFor(userId);
  const result = await push.send({ tokens, title: 'Hi', body: 'There' });
  return result.delivered.sort();
}

const state = async () => ({
  sessions: await all('SELECT * FROM refresh_tokens ORDER BY id'),
  devices: await all('SELECT * FROM device_tokens ORDER BY id'),
  events: await revokedEvents(),
});

describe('sessions and devices', () => {
  let userId: string;
  beforeEach(async () => {
    userId = await register('a@example.com');
  });

  it('lists the live sessions of the caller only, and marks this one', async () => {
    await register('b@example.com');
    await signIn('b@example.com');
    const first = await signIn('a@example.com');
    const second = await signIn('a@example.com');
    await refresh(first.refresh).expect(200);

    const { body } = await api('get', '/me/sessions', second.access).expect(200);
    expect(body.page.total).toBe(2);
    expect(body.data.map((s: { id: string; current: boolean }) => [s.id, s.current])).toEqual([
      [first.id, false],
      [second.id, true],
    ]);
    expect(Object.keys(body.data[0]).sort()).toEqual(
      ['current', 'expiresAt', 'id', 'lastRenewedAt', 'signedInAt'].sort(),
    );
    const page = await api('get', '/me/sessions?pageSize=1&page=2', second.access).expect(200);
    expect(page.body.data).toHaveLength(1);
  });

  it('ends a session: it cannot refresh, its access token stops and it gets no push', async () => {
    const kept = await signIn('a@example.com');
    const lost = await signIn('a@example.com');
    await putDevice(kept.access, 'kept-phone');
    await putDevice(lost.access, 'lost-phone');
    expect(await pushedTo(userId)).toEqual(['kept-phone', 'lost-phone']);

    const reply = await endSessions(kept.access, `?sessionId=${lost.id}`).expect(200);
    expect(reply.body).toEqual({ ended: 1 });
    await refresh(lost.refresh).expect(401);
    await api('get', '/me/sessions', lost.access).expect(401);
    await api('put', '/me/devices', lost.access).send({ token: 'lost-phone' }).expect(401);
    expect(await pushedTo(userId)).toEqual(['kept-phone']);
    expect(await revokedEvents()).toEqual([{ userId, sessionId: lost.id }]);
    await refresh(kept.refresh).expect(200);
    // Renewing a session keeps its device.
    expect(await pushedTo(userId)).toEqual(['kept-phone']);
  });

  it('ends all other sessions', async () => {
    const mine = await signIn('a@example.com');
    const others = [await signIn('a@example.com'), await signIn('a@example.com')];
    await putDevice(mine.access, 'mine');
    await putDevice(others[0]!.access, 'other');

    expect((await endSessions(mine.access, '?others=true').expect(200)).body).toEqual({ ended: 2 });
    for (const other of others) await refresh(other.refresh).expect(401);
    expect(await pushedTo(userId)).toEqual(['mine']);
    expect(await revokedEvents()).toHaveLength(2);
    await refresh(mine.refresh).expect(200);
  });

  it('does nothing extra when the same request is sent again', async () => {
    const mine = await signIn('a@example.com');
    const other = await signIn('a@example.com');
    await putDevice(mine.access, 'phone');
    await endSessions(mine.access, `?sessionId=${other.id}`).expect(200);
    const before = await state();

    await putDevice(mine.access, 'phone');
    expect((await endSessions(mine.access, `?sessionId=${other.id}`).expect(200)).body).toEqual({
      ended: 0,
    });
    expect((await endSessions(mine.access, '?others=true').expect(200)).body).toEqual({ ended: 0 });
    expect(await state()).toEqual(before);
  });

  it('keeps one row when a device is registered many times at once', async () => {
    const mine = await signIn('a@example.com');
    await Promise.all(Array.from({ length: 5 }, () => putDevice(mine.access, 'phone')));
    expect(await all('SELECT token FROM device_tokens')).toEqual([{ token: 'phone' }]);
  });

  it('keeps one token for a session, and accepts the longest one', async () => {
    const mine = await signIn('a@example.com');
    await putDevice(mine.access, 'old');
    // Not compressible, as a real token would not be.
    const long = Array.from({ length: 128 }, () => randomUUID().slice(0, 32)).join('');
    await putDevice(mine.access, long);
    expect(await pushedTo(userId)).toEqual([long]);
    await directory.forget([long]);
    expect(await all('SELECT 1 FROM device_tokens')).toEqual([]);
  });

  it('moves a phone to the account that signed in on it last', async () => {
    const otherId = await register('b@example.com');
    const first = await signIn('a@example.com');
    const second = await signIn('b@example.com');
    await putDevice(first.access, 'shared-phone');
    await putDevice(second.access, 'shared-phone');
    expect(await pushedTo(userId)).toEqual([]);
    expect(await pushedTo(otherId)).toEqual(['shared-phone']);
  });

  it.each([
    ['logout', (s: { access: string }) => api('post', '/auth/logout', s.access).send({})],
    [
      'a used refresh token sent again',
      async (s: { refresh: string }) => {
        await refresh(s.refresh).expect(200);
        await refresh(s.refresh).expect(401);
      },
    ],
  ])('stops push and announces it after %s', async (_name, end) => {
    const mine = await signIn('a@example.com');
    await putDevice(mine.access, 'phone');
    await end(mine);
    expect(await pushedTo(userId)).toEqual([]);
    expect(await revokedEvents()).toEqual([{ userId, sessionId: mine.id }]);
  });

  it('stops push after a password change in another session, and for a blocked account', async () => {
    const mine = await signIn('a@example.com');
    const other = await signIn('a@example.com');
    await putDevice(mine.access, 'mine');
    await putDevice(other.access, 'other');
    await api('post', '/auth/password/change', mine.access)
      .send({ currentPassword: password, newPassword: 'another horse' })
      .expect(200);
    expect(await pushedTo(userId)).toEqual(['mine']);
    await db.query(`UPDATE users SET status = 'suspended'`);
    expect(await pushedTo(userId)).toEqual([]);
  });

  it('refuses a stranger and another user, and changes nothing', async () => {
    await register('b@example.com');
    const victim = await signIn('a@example.com');
    await putDevice(victim.access, 'victim-phone');
    const attacker = await signIn('b@example.com');
    const before = await state();

    await api('get', '/me/sessions').expect(401);
    await endSessions(undefined, `?sessionId=${victim.id}`).expect(401);
    await api('put', '/me/devices').send({ token: 'x' }).expect(401);
    await endSessions(attacker.access, `?sessionId=${victim.id}`).expect(404);
    await endSessions(attacker.access, `?sessionId=${randomUUID()}`).expect(404);
    await endSessions(attacker.access, '?others=true').expect(200);
    expect(await state()).toEqual(before);
  });

  it('refuses bad input', async () => {
    const mine = await signIn('a@example.com');
    await signIn('a@example.com');
    const before = await state();
    for (const body of [
      {},
      { token: '' },
      { token: 'two words' },
      { token: 'x'.repeat(4097) },
      { token: 5 },
      { token: 'ok', userId: randomUUID() },
    ]) {
      const reply = await api('put', '/me/devices', mine.access).send(body).expect(400);
      expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    }
    for (const query of [
      '',
      '?others=false',
      '?sessionId=nope',
      `?sessionId=${mine.id}&others=true`,
      '?all=true',
    ]) {
      await endSessions(mine.access, query).expect(400);
    }
    await api('get', '/me/sessions?userId=x', mine.access).expect(400);
    await api('get', '/me/sessions?pageSize=101', mine.access).expect(400);
    expect(await state()).toEqual(before);
  });
});

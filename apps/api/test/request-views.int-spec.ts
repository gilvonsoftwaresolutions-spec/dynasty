import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InMemoryRequestParties, type Role } from '@dm/contracts';
import { RequestStatusService } from '@dm/m06-service-requests';
import { loadConfig } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The application is built as in production, with the real permission check. Test headers stand
// in for the sign-in, and a fake says who serves each request.
const config = loadConfig();
const schema = `test_views_${process.pid}`;
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);

const [alice, bob, rider, driver, restaurant, staff, stranger] = Array.from({ length: 7 }, () =>
  randomUUID(),
) as [string, string, string, string, string, string, string];

const db = new pg.Client({ connectionString: config.DATABASE_URL });
const parties = new InMemoryRequestParties();
let app: INestApplication;
let parcel: string;
let food: string;
let ride: string;

/** Written directly: the triggers of task 44 write the history. */
async function make(customerId: string, serviceType: string, ageMinutes: number) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO service_requests (id, customer_id, service_type, quote_id, amount, promo_code,
       created_at)
     VALUES ($1, $2, $3, $4, 350, 'SECRET', now() - make_interval(mins => $5))`,
    [id, customerId, serviceType, randomUUID(), ageMinutes],
  );
  return id;
}

beforeAll(async () => {
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path = ${schema}`);
  for (const name of [
    '0002_outbox_and_consumed_events',
    '0004_idempotency_keys',
    '0005_users_and_login_events',
    '0007_service_requests',
    '0013_request_status',
    '0014_roles_and_permissions',
    '0016_request_status_history',
  ]) {
    const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
    await db.query(readFileSync(file, 'utf8'));
  }
  app = await createApp(
    { ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined },
    undefined,
    {
      resolve: async (req) => {
        const { headers } = req as { headers: Record<string, string> };
        const userId = headers['x-user'];
        return userId ? { userId, roles: [headers['x-role'] as Role] } : null;
      },
    },
    { parties },
  );
  await app.init();

  parcel = await make(alice, 'parcel', 30);
  food = await make(alice, 'food', 20);
  ride = await make(bob, 'ride', 10);
  parties.add({ requestId: parcel, customerId: alice, providerId: rider });
  parties.add({ requestId: food, customerId: alice, restaurantId: restaurant });
  parties.add({ requestId: ride, customerId: bob, providerId: driver });

  const statuses = app.get(RequestStatusService, { strict: false });
  await statuses.change({ requestId: parcel, to: 'confirmed' });
  await statuses.change({ requestId: parcel, to: 'assigned', changedBy: staff });
});
afterAll(async () => {
  await app?.close();
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});

const get = (path: string, user?: string, role?: Role) => {
  const call = request(app.getHttpServer()).get(`/api/v1/requests${path}`);
  return user ? call.set('x-user', user).set('x-role', role!) : call;
};
const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id);

describe('request detail and history in PostgreSQL', () => {
  it.each([
    ['customer', () => alice, () => [food, parcel]],
    ['customer', () => bob, () => [ride]],
    ['rider', () => rider, () => [parcel]],
    ['driver', () => driver, () => [ride]],
    ['restaurant', () => restaurant, () => [food]],
    ['admin', () => staff, () => [ride, food, parcel]],
    ['customer', () => stranger, () => []],
    ['rider', () => stranger, () => []],
    ['restaurant', () => stranger, () => []],
  ] as const)('scopes what a %s sees (%#)', async (role, user, seen) => {
    const { body } = await get('', user(), role).expect(200);
    expect(ids(body)).toEqual(seen());
    expect(body.page.total).toBe(seen().length);
    for (const id of [parcel, food, ride]) {
      await get(`/${id}`, user(), role).expect((seen() as string[]).includes(id) ? 200 : 404);
    }
  });

  it('gives the request with its history in order, without internal fields', async () => {
    const { body } = await get(`/${parcel}`, alice, 'customer').expect(200);
    expect(Object.keys(body.request).sort()).toEqual(
      ['amount', 'createdAt', 'customerId', 'id', 'quoteId', 'serviceType', 'status'].sort(),
    );
    expect(body.request).toMatchObject({ id: parcel, status: 'assigned', amount: 350 });
    expect(body.details).toEqual({});
    expect(body.history).toEqual([
      { from: null, to: 'pending_payment', at: expect.any(String) },
      { from: 'pending_payment', to: 'confirmed', at: expect.any(String) },
      { from: 'confirmed', to: 'assigned', at: expect.any(String) },
    ]);
    for (const { at } of body.history) expect(new Date(at).toISOString()).toBe(at);
    expect(JSON.stringify(body)).not.toContain('SECRET');

    const seen = await get(`/${parcel}`, staff, 'admin').expect(200);
    expect(seen.body.history.map((h: { changedBy: string }) => h.changedBy)).toEqual([
      alice,
      null,
      staff,
    ]);
  });

  it('pages a scoped list without overlap, and counts past the end', async () => {
    const page = async (n: number) =>
      (await get(`?pageSize=2&page=${n}`, staff, 'admin').expect(200)).body;
    expect(ids(await page(1))).toEqual([ride, food]);
    expect(ids(await page(2))).toEqual([parcel]);
    expect(await page(3)).toEqual({ data: [], page: { page: 3, pageSize: 2, total: 3 } });
  });

  it('refuses people without permission and bad input', async () => {
    for (const path of ['', `/${parcel}`]) {
      await get(path).expect(401);
      for (const role of ['ops', 'finance', 'support'] as const) {
        await get(path, staff, role).expect(403);
      }
    }
    await get('/not-an-id', alice, 'customer').expect(400);
    await get(`/${randomUUID()}`, staff, 'admin').expect(404);
    await get('?page=0', alice, 'customer').expect(400);
    await get('?pageSize=1000', alice, 'customer').expect(400);
  });

  it('answers the same when asked twice, and writes nothing', async () => {
    const counts = async () =>
      (
        await db.query(
          `SELECT (SELECT count(*) FROM service_requests) AS requests,
                  (SELECT count(*) FROM service_request_status_history) AS history,
                  (SELECT count(*) FROM outbox_events) AS events,
                  (SELECT count(*) FROM idempotency_keys) AS keys,
                  (SELECT max(updated_at) FROM service_requests) AS updated`,
        )
      ).rows[0];
    const before = await counts();
    for (const path of ['', `/${parcel}`]) {
      const first = await get(path, alice, 'customer').expect(200);
      const again = await get(path, alice, 'customer').expect(200);
      expect(again.body).toEqual(first.body);
    }
    expect(await counts()).toEqual(before);
  });
});

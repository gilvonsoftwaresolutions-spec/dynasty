import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createEnvelope,
  InMemoryQuoteProvider,
  REQUEST_STATUSES,
  type RequestStatus,
  type Role,
} from '@dm/contracts';
import {
  createRequestStatusWorker,
  RequestStatusService,
  TRANSITIONS,
} from '@dm/m06-service-requests';
import { createPool, deliverEvent, inTransaction, loadConfig } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The history cannot be truncated, so each test looks only at the requests it made.
const config = loadConfig();
const schema = `test_history_${process.pid}`;
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const customerId = '00000000-0000-4000-8000-000000000001';
const opsId = '00000000-0000-4000-8000-0000000000aa';

const db = new pg.Client({ connectionString: config.DATABASE_URL });
const quotes = new InMemoryQuoteProvider();
let app: INestApplication;
let pool: pg.Pool;
let statuses: RequestStatusService;
let worker: ReturnType<typeof createRequestStatusWorker>;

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
        const role = (req as { headers: Record<string, string> }).headers['x-role'] as Role;
        if (!role) return null;
        return { userId: role === 'ops' ? opsId : customerId, roles: [role] };
      },
    },
    { quotes },
  );
  await app.init();
  statuses = app.get(RequestStatusService, { strict: false });
  pool = createPool(address.href);
  worker = createRequestStatusWorker({
    database: address.href,
    paymentWindows: async () => [{ serviceType: 'parcel', minutes: 15 }],
  });
});
afterAll(async () => {
  await worker?.close();
  await pool?.end();
  await app?.close();
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});

const history = async (id: string) =>
  (
    await db.query(
      `SELECT version, from_status, to_status, changed_by FROM service_request_status_history
        WHERE request_id = $1 ORDER BY version`,
      [id],
    )
  ).rows.map((r) => [r.version, r.from_status, r.to_status, r.changed_by]);
const current = async (id: string) =>
  (await db.query('SELECT status, version FROM service_requests WHERE id = $1', [id])).rows[0];
const total = async () =>
  (await db.query('SELECT count(*)::int AS n FROM service_request_status_history')).rows[0].n;

/** Written directly: the trigger records this too. */
async function make(status: RequestStatus = 'pending_payment', ageMinutes = 0) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO service_requests (id, customer_id, service_type, status, quote_id, amount,
       created_at)
     VALUES ($1, $2, 'parcel', $3, $4, 350, now() - make_interval(mins => $5))`,
    [id, customerId, status, randomUUID(), ageMinutes],
  );
  return id;
}
const created = (status: RequestStatus = 'pending_payment') => [1, null, status, customerId];

const resolve = (id: string, outcome: string, role?: Role) => {
  const call = request(app.getHttpServer()).post(`/api/v1/admin/requests/${id}/resolve`);
  return (role ? call.set('x-role', role) : call).send({ outcome });
};

describe('request status history', () => {
  it('records the creation once, however often the request is sent', async () => {
    const quoteId = randomUUID();
    quotes.add({
      id: quoteId,
      customerId,
      serviceType: 'parcel',
      amount: 350,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    const key = randomUUID();
    const send = (idempotencyKey: string) =>
      request(app.getHttpServer())
        .post('/api/v1/requests')
        .set('x-role', 'customer')
        .set('Idempotency-Key', idempotencyKey)
        .send({ quoteId })
        .expect(200);
    const { body } = await send(key);
    await send(key);
    await send(randomUUID());
    expect(await history(body.request.id)).toEqual([created()]);
  });

  it('records every allowed move and nothing for a refused one', async () => {
    for (const from of REQUEST_STATUSES) {
      for (const to of REQUEST_STATUSES.filter((status) => status !== from)) {
        const id = await make(from);
        const allowed = TRANSITIONS[from].includes(to);
        await statuses.change({ requestId: id, to }).catch(() => {});
        expect(await history(id), `${from} > ${to}`).toEqual([
          created(from),
          ...(allowed ? [[2, from, to, null]] : []),
        ]);
      }
    }
  });

  it('keeps the whole life of a request in order, with who changed it', async () => {
    const id = await make();
    await statuses.change({ requestId: id, to: 'confirmed' });
    await statuses.change({ requestId: id, to: 'assigned', changedBy: opsId });
    await statuses.change({ requestId: id, to: 'in_progress', changedBy: customerId });
    await resolve(id, 'failed', 'ops').expect(200);
    expect(await history(id)).toEqual([
      created(),
      [2, 'pending_payment', 'confirmed', null],
      [3, 'confirmed', 'assigned', opsId],
      [4, 'assigned', 'in_progress', customerId],
      [5, 'in_progress', 'failed', opsId],
    ]);
  });

  it('adds nothing when the same change is sent again, one after another or together', async () => {
    const id = await make('confirmed');
    const replies = await Promise.all(
      Array.from({ length: 6 }, () => resolve(id, 'cancelled', 'ops')),
    );
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    await resolve(id, 'cancelled', 'ops').expect(200);
    expect(await history(id)).toEqual([created('confirmed'), [2, 'confirmed', 'cancelled', opsId]]);
  });

  it('records expiry and payment as changes of the system, once', async () => {
    const old = await make('pending_payment', 16);
    await worker.sweep();
    await worker.sweep();
    const paid = await make();
    const event = createEnvelope({
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { requestId: paid },
    });
    await deliverEvent(pool, worker.consumers, event);
    await deliverEvent(pool, worker.consumers, event);
    expect(await history(old)).toEqual([created(), [2, 'pending_payment', 'expired', null]]);
    expect(await history(paid)).toEqual([created(), [2, 'pending_payment', 'confirmed', null]]);
  });

  it('does not give a system change the name of an earlier one in the same transaction', async () => {
    const id = await make('confirmed');
    await inTransaction(pool, async (tx) => {
      await statuses.change({ requestId: id, to: 'assigned', changedBy: opsId, tx });
      await statuses.change({ requestId: id, to: 'in_progress', tx });
    });
    expect((await history(id)).map((row) => row[3])).toEqual([customerId, opsId, null]);
  });

  it('keeps neither the change nor the row when the transaction fails', async () => {
    const id = await make('in_progress');
    await expect(
      inTransaction(pool, async (tx) => {
        await statuses.change({ requestId: id, to: 'completed', tx });
        throw new Error('proof not saved');
      }),
    ).rejects.toThrow('proof not saved');
    expect(await history(id)).toEqual([created('in_progress')]);
  });

  it('does not change the status when the history cannot be written', async () => {
    const id = await make('confirmed');
    await db.query(`ALTER TABLE service_request_status_history
      ADD CONSTRAINT service_request_status_history_broken CHECK (false) NOT VALID`);
    try {
      await resolve(id, 'failed', 'ops').expect(500);
      await expect(make()).rejects.toThrow('history_broken');
    } finally {
      await db.query(`ALTER TABLE service_request_status_history
        DROP CONSTRAINT service_request_status_history_broken`);
    }
    expect(await current(id)).toEqual({ status: 'confirmed', version: 1 });
  });

  it('records a status changed by hand, and refuses one that keeps the version', async () => {
    const id = await make('confirmed');
    await expect(
      db.query(`UPDATE service_requests SET status = 'failed' WHERE id = $1`, [id]),
    ).rejects.toThrow('duplicate key');
    expect(await current(id)).toEqual({ status: 'confirmed', version: 1 });
    await db.query(
      `UPDATE service_requests SET status = 'failed', version = version + 1 WHERE id = $1`,
      [id],
    );
    expect(await history(id)).toEqual([created('confirmed'), [2, 'confirmed', 'failed', null]]);
  });

  it('cannot be changed or removed', async () => {
    const id = await make();
    const before = await total();
    for (const sql of [
      `UPDATE service_request_status_history SET to_status = 'completed'`,
      'DELETE FROM service_request_status_history',
      'TRUNCATE service_request_status_history',
      'TRUNCATE service_requests CASCADE',
    ]) {
      await expect(db.query(sql), sql).rejects.toThrow('can only be added to');
    }
    // A request that has a history cannot be removed either.
    await expect(db.query('DELETE FROM service_requests WHERE id = $1', [id])).rejects.toThrow(
      'violates foreign key',
    );
    expect(await total()).toBe(before);
  });

  it('records nothing for a caller without permission or for bad input', async () => {
    const id = await make('confirmed');
    const before = await total();
    await resolve(id, 'cancelled').expect(401);
    await resolve(id, 'cancelled', 'customer').expect(403);
    await resolve(id, 'completed', 'ops').expect(400);
    await resolve('not-an-id', 'cancelled', 'ops').expect(400);
    await resolve(randomUUID(), 'cancelled', 'ops').expect(404);
    expect(await total()).toBe(before);
    expect(await current(id)).toEqual({ status: 'confirmed', version: 1 });
  });
});

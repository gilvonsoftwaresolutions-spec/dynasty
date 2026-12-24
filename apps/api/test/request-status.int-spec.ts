import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createEnvelope, REQUEST_STATUSES, type RequestStatus } from '@dm/contracts';
import { createCatalogueReader } from '@dm/m05-service-catalogue';
import {
  createRequestStatusWorker,
  RequestStatusService,
  TRANSITIONS,
} from '@dm/m06-service-requests';
import type { INestApplication } from '@nestjs/common';
import { createPool, deliverEvent, inTransaction, loadConfig, parseEvent } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_status_${process.pid}`;
const opsId = '00000000-0000-4000-8000-0000000000aa';

describe('request status in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const address = new URL(config.DATABASE_URL);
  address.searchParams.set('options', `-c search_path=${schema}`);
  let app: INestApplication;
  let pool: pg.Pool;
  let statuses: RequestStatusService;
  let catalogue: ReturnType<typeof createCatalogueReader>;
  let worker: ReturnType<typeof createRequestStatusWorker>;

  const all = async (sql: string) => (await db.query(sql)).rows;
  const events = () => all('SELECT * FROM outbox_events ORDER BY seq');
  const row = async (id: string) =>
    (await db.query('SELECT * FROM service_requests WHERE id = $1', [id])).rows[0];
  const make = async (status: RequestStatus = 'pending_payment', ageMinutes = 0) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO service_requests (id, customer_id, service_type, status, quote_id, amount,
         created_at)
       VALUES ($1, $2, 'parcel', $3, $4, 350, now() - make_interval(mins => $5))`,
      [id, randomUUID(), status, randomUUID(), ageMinutes],
    );
    return id;
  };
  const resolve = (id: string, outcome: string) =>
    request(app.getHttpServer()).post(`/api/v1/admin/requests/${id}/resolve`).send({ outcome });
  const paid = (requestId: string) =>
    createEnvelope({
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { requestId },
    });

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0002_outbox_and_consumed_events',
      '0006_service_catalogue',
      '0007_service_requests',
      '0013_request_status',
      '0005_users_and_login_events',
      '0014_roles_and_permissions',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    app = await createApp({ ...config, DATABASE_URL: address.href }, undefined, {
      resolve: async () => ({ userId: opsId, roles: ['ops'] }),
    });
    await app.init();
    statuses = app.get(RequestStatusService, { strict: false });
    pool = createPool(address.href);
    catalogue = createCatalogueReader(address.href);
    worker = createRequestStatusWorker({
      database: address.href,
      paymentWindows: async () =>
        (await catalogue.list()).map(({ type, settings }) => ({
          serviceType: type,
          minutes: settings.paymentWindowMinutes,
        })),
    });
  });
  afterAll(async () => {
    await worker?.close();
    await catalogue?.close();
    await pool?.end();
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(() => db.query('TRUNCATE service_requests, outbox_events, consumed_events'));

  it('allows exactly the moves in the table, each with its events', async () => {
    for (const from of REQUEST_STATUSES) {
      for (const to of REQUEST_STATUSES.filter((status) => status !== from)) {
        await db.query('TRUNCATE outbox_events');
        const id = await make(from);
        const outcome = await statuses.change({ requestId: id, to }).then(
          () => 'ok',
          (error: { code: string }) => error.code,
        );
        const allowed = TRANSITIONS[from].includes(to);
        expect(outcome, `${from} > ${to}`).toBe(allowed ? 'ok' : 'INVALID_STATE');
        expect(await row(id)).toMatchObject({
          status: allowed ? to : from,
          version: allowed ? 2 : 1,
        });
        const own = ['confirmed', 'cancelled', 'completed', 'expired', 'failed'].includes(to);
        expect((await events()).map((e) => e.type)).toEqual(
          allowed ? [...(own ? [`request.${to}`] : []), 'request.status_changed'] : [],
        );
      }
    }
  });

  it('writes valid events that say what changed and who did it', async () => {
    const id = await make('confirmed');
    await resolve(id, 'failed').expect(200);
    for (const event of await events()) {
      expect(() =>
        parseEvent({
          ...event,
          occurredAt: event.occurred_at.toISOString(),
          correlationId: undefined,
        }),
      ).not.toThrow();
      expect(event.payload).toMatchObject({
        requestId: id,
        serviceType: 'parcel',
        amount: 350,
        from: 'confirmed',
        to: 'failed',
        version: 2,
        changedBy: opsId,
      });
    }
  });

  it('refuses a status the machine does not know, even written directly', async () => {
    await expect(make('delivered' as RequestStatus)).rejects.toThrow('status_check');
  });

  it('lets one of two different changes made together win', async () => {
    for (let i = 0; i < 10; i++) {
      await db.query('TRUNCATE outbox_events');
      const id = await make('confirmed');
      const replies = await Promise.all([resolve(id, 'cancelled'), resolve(id, 'failed')]);
      expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await row(id)).version).toBe(2);
      expect(await events()).toHaveLength(2);
    }
  });

  it('creates one change when the same resolve arrives many times at once', async () => {
    const id = await make('confirmed');
    const replies = await Promise.all(Array.from({ length: 6 }, () => resolve(id, 'cancelled')));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect((await row(id)).version).toBe(2);
    expect(await events()).toHaveLength(2);
  });

  it('decides by the version, not only by the status', async () => {
    const id = await make('confirmed');
    // Changed by someone after it was read, without the status differing.
    const blocker = new pg.Client({ connectionString: address.href });
    await blocker.connect();
    await blocker.query('BEGIN');
    await blocker.query('UPDATE service_requests SET version = 2 WHERE id = $1', [id]);
    const attempt = statuses.change({ requestId: id, to: 'assigned' });
    const refused = expect(attempt).rejects.toMatchObject({ code: 'CONFLICT' });
    await new Promise((done) => setTimeout(done, 200));
    await blocker.query('COMMIT');
    await blocker.end();
    await refused;
    expect(await events()).toEqual([]);
  });

  it("saves nothing when the caller's transaction fails", async () => {
    const id = await make('in_progress');
    await expect(
      inTransaction(pool, async (tx) => {
        await statuses.change({ requestId: id, to: 'completed', tx });
        throw new Error('proof not saved');
      }),
    ).rejects.toThrow('proof not saved');
    expect(await row(id)).toMatchObject({ status: 'in_progress', version: 1 });
    expect(await events()).toEqual([]);
  });

  it('confirms once when the same payment event is delivered again and again', async () => {
    const id = await make();
    const event = paid(id);
    await Promise.all(Array.from({ length: 4 }, () => deliverEvent(pool, worker.consumers, event)));
    // A second event for the same payment changes nothing either.
    await deliverEvent(pool, worker.consumers, paid(id));
    expect(await row(id)).toMatchObject({ status: 'confirmed', version: 2 });
    expect((await events()).map((e) => e.type)).toEqual([
      'request.confirmed',
      'request.status_changed',
    ]);
  });

  it('keeps a payment event for an unknown request, to be looked at', async () => {
    await expect(deliverEvent(pool, worker.consumers, paid(randomUUID()))).rejects.toThrow();
    expect(await all('SELECT * FROM consumed_events')).toEqual([]);
  });

  it('expires only unpaid requests older than the payment window of their service', async () => {
    const old = await make('pending_payment', 16);
    const young = await make('pending_payment', 14);
    const confirmed = await make('confirmed', 60);
    expect(await worker.sweep()).toBe(1);
    expect(await worker.sweep()).toBe(0);
    expect((await row(old)).status).toBe('expired');
    expect((await row(young)).status).toBe('pending_payment');
    expect((await row(confirmed)).status).toBe('confirmed');
    expect((await events()).map((e) => e.type)).toEqual([
      'request.expired',
      'request.status_changed',
    ]);
    // A payment that arrives afterwards does not bring it back.
    await deliverEvent(pool, worker.consumers, paid(old));
    expect((await row(old)).status).toBe('expired');
  });

  it('follows a changed payment window', async () => {
    const id = await make('pending_payment', 14);
    await db.query(`UPDATE service_settings SET payment_window_minutes = 10`);
    try {
      expect(await worker.sweep()).toBe(1);
      expect((await row(id)).status).toBe('expired');
    } finally {
      await db.query(`UPDATE service_settings SET payment_window_minutes = 15`);
    }
  });

  it('expires once when several workers sweep together', async () => {
    for (let i = 0; i < 20; i++) await make('pending_payment', 30);
    const counts = await Promise.all([worker.sweep(), worker.sweep(), worker.sweep()]);
    expect(counts.reduce((a, b) => a + b)).toBe(20);
    expect(await events()).toHaveLength(40);
  });
});

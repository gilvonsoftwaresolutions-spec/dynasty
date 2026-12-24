import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { InMemoryPromoValidator, InMemoryQuoteProvider, type Quote } from '@dm/contracts';
import { RequestsService } from '@dm/m06-service-requests';
import { loadConfig, parseEvent } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_requests_${process.pid}`;
const customerId = '00000000-0000-4000-8000-000000000001';

describe('request creation in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const quotes = new InMemoryQuoteProvider();
  const promos = new InMemoryPromoValidator();
  let app: INestApplication;

  const all = async (table: string) => (await db.query(`SELECT * FROM ${table}`)).rows;
  const newQuote = (extra: Partial<Quote> = {}): string => {
    const id = randomUUID();
    quotes.add({
      id,
      customerId,
      serviceType: 'food',
      amount: 780,
      expiresAt: '2099-01-01T00:00:00Z',
      ...extra,
    });
    return id;
  };
  const post = (quoteId: string) =>
    request(app.getHttpServer())
      .post('/api/v1/requests')
      .set('Idempotency-Key', randomUUID())
      .send({ quoteId });

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0002_outbox_and_consumed_events',
      '0007_service_requests',
      '0005_users_and_login_events',
      '0014_roles_and_permissions',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    await db.query('CREATE TABLE extra_details (request_id uuid REFERENCES service_requests (id))');
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp(
      { ...config, DATABASE_URL: address.href },
      undefined,
      { resolve: async () => ({ userId: customerId, roles: ['customer'] }) },
      { quotes, promos },
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(() => db.query('TRUNCATE extra_details, service_requests, outbox_events'));

  it('creates one request for many copies of one call, and refuses the key again', async () => {
    const key = randomUUID();
    const send = (quoteId: string) =>
      request(app.getHttpServer())
        .post('/api/v1/requests')
        .set('Idempotency-Key', key)
        .send({ quoteId });
    const quoteId = newQuote();
    const replies = await Promise.all(Array.from({ length: 4 }, () => send(quoteId)));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(replies.map((r) => r.body.request.id)).size).toBe(1);
    expect(replies.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(3);
    expect((await send(newQuote()).expect(409)).body.error.code).toBe('CONFLICT');
    expect(await all('service_requests')).toHaveLength(1);
    expect(await all('outbox_events')).toHaveLength(1);
  });

  it('saves the request and one valid request.created event', async () => {
    const quoteId = newQuote();
    const { body } = await post(quoteId).expect(200);
    const [row] = await all('service_requests');
    expect(row).toMatchObject({
      id: body.request.id,
      customer_id: customerId,
      service_type: 'food',
      status: 'pending_payment',
      quote_id: quoteId,
      amount: 780,
      version: 1,
    });
    const [event] = await all('outbox_events');
    expect(event.type).toBe('request.created');
    expect(event.payload).toEqual({
      requestId: row.id,
      customerId,
      serviceType: 'food',
      amount: 780,
    });
    expect(() =>
      parseEvent({
        ...event,
        occurredAt: event.occurred_at.toISOString(),
        correlationId: undefined,
      }),
    ).not.toThrow();
  });

  it('makes one request when one quote is sent many times at once', async () => {
    const quoteId = newQuote();
    const replies = await Promise.all(Array.from({ length: 6 }, () => post(quoteId)));
    expect(replies.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(replies.map((r) => r.body.request.id)).size).toBe(1);
    expect(await all('service_requests')).toHaveLength(1);
    expect(await all('outbox_events')).toHaveLength(1);
  });

  it('saves nothing and keeps the quote when reserving the promo fails', async () => {
    const quoteId = newQuote({ promoCode: 'SAVE' });
    const reserve = vi.spyOn(promos, 'reserve').mockRejectedValueOnce(new Error('promo down'));
    await post(quoteId).expect(500);
    expect(await all('service_requests')).toEqual([]);
    expect(await all('outbox_events')).toEqual([]);
    expect(quotes.consumedBy(quoteId)).toBeUndefined();

    await post(quoteId).expect(200);
    expect(await all('service_requests')).toHaveLength(1);
    reserve.mockRestore();
  });

  it("saves another module's details in the same transaction, or nothing", async () => {
    const requests = app.get(RequestsService);
    const quoteId = newQuote();
    await expect(
      requests.create({
        customerId,
        quoteId,
        alsoWrite: async (tx, saved) => {
          await tx.query('INSERT INTO extra_details VALUES ($1)', [saved.id]);
          throw new Error('details failed');
        },
      }),
    ).rejects.toThrow('details failed');
    expect(await all('service_requests')).toEqual([]);
    expect(await all('extra_details')).toEqual([]);

    const { request: made, created } = await requests.create({
      customerId,
      quoteId,
      alsoWrite: async (tx, saved) => {
        await tx.query('INSERT INTO extra_details VALUES ($1)', [saved.id]);
      },
    });
    expect(created).toBe(true);
    expect(await all('extra_details')).toEqual([{ request_id: made.id }]);
  });
});

// Task 47 with PostgreSQL: an extension's own table changes with the request, or not at all.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import {
  InMemoryPromoValidator,
  InMemoryQuoteProvider,
  type ExtensionContext,
  type ServiceExtension,
} from '@dm/contracts';
import { RequestsService, RequestStatusService, ServiceExtensions } from '@dm/m06-service-requests';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import { createApp } from '../src/create-app.js';

const config = loadConfig();
const schema = `test_extensions_${process.pid}`;
const customerId = '00000000-0000-4000-8000-000000000001';

describe('service extensions in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  const quotes = new InMemoryQuoteProvider();
  let app: INestApplication;
  let fail = false;

  // A fake with a table of its own, which Module 06 never hears of.
  const fake: ServiceExtension = {
    serviceType: 'parcel',
    async onCreate({ requestId, tx }: ExtensionContext) {
      await tx!.query('INSERT INTO fake_details (request_id) VALUES ($1)', [requestId]);
      if (fail) throw new Error('stop');
    },
    async onRead({ requestId }) {
      const { rows } = await db.query('SELECT * FROM fake_details WHERE request_id = $1', [
        requestId,
      ]);
      return { cancelled: rows[0]?.cancelled };
    },
    async onCancel({ requestId, tx }) {
      await tx!.query('UPDATE fake_details SET cancelled = true WHERE request_id = $1', [
        requestId,
      ]);
      if (fail) throw new Error('stop');
    },
  };

  const newQuote = (): string => {
    const id = randomUUID();
    quotes.add({
      id,
      customerId,
      serviceType: 'parcel',
      amount: 350,
      expiresAt: '2099-01-01T00:00:00Z',
    });
    return id;
  };
  const all = async (table: string) => (await db.query(`SELECT * FROM ${table}`)).rows;

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0002_outbox_and_consumed_events',
      '0007_service_requests',
      '0013_request_status',
      '0005_users_and_login_events',
      '0014_roles_and_permissions',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    await db.query(`CREATE TABLE fake_details (
      request_id uuid PRIMARY KEY REFERENCES service_requests (id),
      cancelled boolean NOT NULL DEFAULT false)`);
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp({ ...config, DATABASE_URL: address.href }, undefined, undefined, {
      quotes,
      promos: new InMemoryPromoValidator(),
    });
    await app.init();
    app.get(ServiceExtensions).register(fake);
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  beforeEach(async () => {
    fail = false;
    await db.query('TRUNCATE fake_details, service_requests, outbox_events');
  });

  const create = (quoteId: string) => app.get(RequestsService).create({ customerId, quoteId });
  const cancel = (requestId: string) =>
    app.get(RequestStatusService).change({ requestId, to: 'cancelled' });

  it('saves one request and one set of details for many copies', async () => {
    const quoteId = newQuote();
    await Promise.all(Array.from({ length: 4 }, () => create(quoteId)));
    expect(await all('service_requests')).toHaveLength(1);
    expect(await all('fake_details')).toHaveLength(1);
  });

  it('saves nothing when the extension refuses the create', async () => {
    fail = true;
    await expect(create(newQuote())).rejects.toThrow('stop');
    for (const table of ['service_requests', 'fake_details', 'outbox_events']) {
      expect(await all(table)).toEqual([]);
    }
  });

  it('cancels the request and the details together, or neither', async () => {
    const { request } = await create(newQuote());
    fail = true;
    await expect(cancel(request.id)).rejects.toThrow('stop');
    expect((await all('service_requests'))[0].status).toBe('pending_payment');
    expect((await all('fake_details'))[0].cancelled).toBe(false);
    expect(await all('outbox_events')).toHaveLength(1);

    fail = false;
    await cancel(request.id);
    expect((await all('service_requests'))[0].status).toBe('cancelled');
    const read = await app.get(RequestsService).read(request.id, customerId);
    expect(read.details).toEqual({ cancelled: true });
  });
});

import { randomUUID } from 'node:crypto';
import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  InMemoryIdempotencyStore,
  InMemoryPromoValidator,
  InMemoryQuoteProvider,
  type Quote,
} from '@dm/contracts';
import { applyApiConventions, ProtectionModule, type Transaction } from '@dm/platform';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ServiceRequestsModule,
  type CallerResolver,
  type RequestStore,
  type ServiceRequest,
} from '../index.js';

const me = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const quote: Quote = {
  id: '11111111-1111-4111-8111-111111111111',
  customerId: me,
  serviceType: 'parcel',
  amount: 350,
  expiresAt: '2099-01-01T00:00:00Z',
};
const url = '/api/v1/requests';

// A stand-in for sign-in: test headers name the caller.
const callers: CallerResolver = {
  resolve: async (req) => {
    const { headers } = req as { headers: Record<string, string> };
    const role = headers['x-test-role'] as 'customer' | undefined;
    return role ? { userId: headers['x-test-user'] ?? me, roles: [role] } : null;
  },
};

// The real store is tested against PostgreSQL in apps/api/test/service-requests.int-spec.ts.
let saved: ServiceRequest[];
const store: RequestStore = {
  findById: async (id) => saved.find((r) => r.id === id),
  findByQuote: async (quoteId) => saved.find((r) => r.quoteId === quoteId),
  insert: async ({ promoCode: _code, ...input }, alsoWrite) => {
    const made: ServiceRequest = { ...input, status: 'pending_payment', createdAt: 'now' };
    await alsoWrite({} as Transaction, made);
    saved.push(made);
    return made;
  },
};

// Repeat protection as the API has it (task 46), with the in-memory fake behind it.
const protection = () =>
  ProtectionModule.register({
    databaseUrl: '',
    redisUrl: '',
    store: new InMemoryIdempotencyStore(),
  });

describe('POST /requests', () => {
  let app: INestApplication;
  let quotes: InMemoryQuoteProvider;
  let promos: InMemoryPromoValidator;

  beforeEach(async () => {
    saved = [];
    quotes = new InMemoryQuoteProvider();
    quotes.add(quote);
    promos = new InMemoryPromoValidator({ SAVE: 50 });
    app = await NestFactory.create(
      {
        ...ServiceRequestsModule.register({ database: store, callers, quotes, promos }),
        imports: [protection()],
      },
      { logger: false },
    );
    applyApiConventions(app);
    await app.init();
  });
  afterEach(() => app.close());

  const post = (body: object, role = 'customer', user = me) =>
    request(app.getHttpServer())
      .post(url)
      .set('x-test-role', role)
      .set('x-test-user', user)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  it('creates a pending request with the quoted total, for the caller only', async () => {
    const reply = await post({ quoteId: quote.id, amount: 1, customerId: other }).expect(200);
    expect(reply.body.request).toMatchObject({
      customerId: me,
      serviceType: 'parcel',
      status: 'pending_payment',
      quoteId: quote.id,
      amount: 350,
    });
    expect(quotes.consumedBy(quote.id)).toBe(reply.body.request.id);
  });

  it('gives the same request back when sent again', async () => {
    const first = await post({ quoteId: quote.id }).expect(200);
    const again = await post({ quoteId: quote.id }).expect(200);
    expect(again.body).toEqual(first.body);
    expect(saved).toHaveLength(1);
  });

  it("does not show or use another customer's quote", async () => {
    await post({ quoteId: quote.id }, 'customer', other).expect(404);
    await post({ quoteId: quote.id }).expect(200);
    const reply = await post({ quoteId: quote.id }, 'customer', other).expect(404);
    expect(reply.body.error.code).toBe('NOT_FOUND');
    expect(saved).toHaveLength(1);
  });

  const postAs = (key: string, quoteId: string, user = me) =>
    request(app.getHttpServer())
      .post(url)
      .set('x-test-role', 'customer')
      .set('x-test-user', user)
      .set('Idempotency-Key', key)
      .send({ quoteId });

  it('replays the first answer for one key, and refuses it for another body', async () => {
    const key = randomUUID();
    const first = await postAs(key, quote.id).expect(200);
    const again = await postAs(key, quote.id).expect(200);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const changed = await postAs(key, randomUUID()).expect(409);
    expect(changed.body.error.code).toBe('CONFLICT');
    expect(saved).toHaveLength(1);
  });

  it('keeps each caller’s keys apart, and asks for a key', async () => {
    const key = randomUUID();
    await postAs(key, quote.id).expect(200);
    // Not a replay of my answer: their own attempt, on a quote that is not theirs.
    await postAs(key, quote.id, other).expect(404);
    await request(app.getHttpServer())
      .post(url)
      .set('x-test-role', 'customer')
      .send({ quoteId: quote.id })
      .expect(400);
    expect(saved).toHaveLength(1);
  });

  it('refuses an expired quote', async () => {
    quotes.add({ ...quote, expiresAt: '2000-01-01T00:00:00Z' });
    const reply = await post({ quoteId: quote.id });
    expect(reply.body.error.code).toBe('QUOTE_EXPIRED');
    expect(saved).toHaveLength(0);
  });

  it('reserves the promo code on the quote, once, without changing the total', async () => {
    const reserve = vi.spyOn(promos, 'reserve');
    quotes.add({ ...quote, promoCode: 'SAVE' });
    const reply = await post({ quoteId: quote.id }).expect(200);
    await post({ quoteId: quote.id }).expect(200);
    expect(reserve.mock.calls).toEqual([['SAVE', me, reply.body.request.id, 350]]);
    expect(reply.body.request.amount).toBe(350);
  });

  it.each([{}, { quoteId: 'abc' }, { quoteId: 5 }, []])('refuses the body %j', async (body) => {
    const reply = await post(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(saved).toHaveLength(0);
  });

  it('refuses a caller who is not signed in', async () => {
    await request(app.getHttpServer())
      .post(url)
      .set('Idempotency-Key', randomUUID())
      .send({ quoteId: quote.id })
      .expect(401);
    expect(saved).toHaveLength(0);
  });

  it.each(['rider', 'driver', 'restaurant', 'admin', 'ops'])('refuses %s', async (role) => {
    await post({ quoteId: quote.id }, role).expect(403);
    expect(saved).toHaveLength(0);
  });
});

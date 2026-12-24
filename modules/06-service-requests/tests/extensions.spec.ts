// Task 47: a fake extension proves the create, read and cancel hooks.
import 'reflect-metadata';
import {
  InMemoryIdempotencyStore,
  InMemoryPromoValidator,
  InMemoryQuoteProvider,
  RecordingServiceExtension,
  type Quote,
  type Role,
} from '@dm/contracts';
import { applyApiConventions, ProtectionModule, type Transaction } from '@dm/platform';
import {
  Inject,
  Injectable,
  Module,
  type INestApplication,
  type OnModuleInit,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RequestsService,
  RequestStatusService,
  ServiceExtensions,
  ServiceRequestsModule,
  type CallerResolver,
  type RequestStore,
  type ServiceRequest,
  type StatusStore,
  type VersionedRequest,
} from '../index.js';

const me = '00000000-0000-4000-8000-000000000001';
const tx = {} as Transaction;
let saved: VersionedRequest[];

// Behaves like a transaction: what `alsoWrite` refuses is not saved.
const store: RequestStore = {
  findById: async (id) => saved.find((r) => r.id === id),
  findByQuote: async (quoteId) => saved.find((r) => r.quoteId === quoteId),
  insert: async ({ promoCode: _code, ...input }, alsoWrite) => {
    const made: ServiceRequest = { ...input, status: 'pending_payment', createdAt: 'now' };
    await alsoWrite(tx, made);
    saved.push({ ...made, version: 1 });
    return made;
  },
};
const statuses: StatusStore = {
  find: async (id) => saved.find((r) => r.id === id),
  move: async (current, to, _by, _tx, alsoWrite) => {
    const moved = { ...current, status: to, version: current.version + 1 };
    await alsoWrite?.(tx, moved);
    saved = saved.map((r) => (r.id === moved.id ? moved : r));
    return moved;
  },
  findUnpaid: async () => [],
};
const callers: CallerResolver = {
  resolve: async (req) => {
    const role = (req as { headers: Record<string, string> }).headers['x-test-role'];
    return role ? { userId: me, roles: [role as Role] } : null;
  },
};

const fake = new RecordingServiceExtension('parcel', { note: 'from the fake' });

/** Attaches itself the way Modules 07, 08 and 09 will. */
@Injectable()
class Attach implements OnModuleInit {
  constructor(@Inject(ServiceExtensions) private readonly extensions: ServiceExtensions) {}
  onModuleInit(): void {
    this.extensions.register(fake);
  }
}
@Module({ providers: [Attach] })
class FakeServiceModule {}

describe('service extensions', () => {
  let app: INestApplication;
  let quotes: InMemoryQuoteProvider;

  const addQuote = (extra: Partial<Quote> = {}): string => {
    const id = crypto.randomUUID();
    quotes.add({
      id,
      customerId: me,
      serviceType: 'parcel',
      amount: 350,
      expiresAt: '2099-01-01T00:00:00Z',
      ...extra,
    });
    return id;
  };
  const hooks = () => fake.calls.map((call) => call.hook);
  const requests = () => app.get(RequestsService);
  const status = () => app.get(RequestStatusService);
  const post = (quoteId: string, key: string, role = 'customer') =>
    request(app.getHttpServer())
      .post('/api/v1/requests')
      .set('x-test-role', role)
      .set('Idempotency-Key', key)
      .send({ quoteId });

  beforeEach(async () => {
    saved = [];
    fake.calls.length = 0;
    quotes = new InMemoryQuoteProvider();
    const module = ServiceRequestsModule.register({
      database: store,
      statuses,
      callers,
      quotes,
      promos: new InMemoryPromoValidator({}),
    });
    const protection = ProtectionModule.register({
      databaseUrl: '',
      redisUrl: '',
      store: new InMemoryIdempotencyStore(),
    });
    app = await NestFactory.create(
      { ...module, imports: [protection, FakeServiceModule] },
      { logger: false },
    );
    applyApiConventions(app);
    await app.init();
  });
  afterEach(() => app.close());

  it('runs create, read and cancel', async () => {
    const quoteId = addQuote();
    const { request: made } = await requests().create({
      customerId: me,
      quoteId,
      input: { any: 'thing' },
    });
    expect(await requests().read(made.id, me)).toMatchObject({
      request: { id: made.id },
      details: { note: 'from the fake' },
    });
    await status().change({ requestId: made.id, to: 'cancelled' });

    expect(hooks()).toEqual(['create', 'read', 'cancel']);
    const context = { requestId: made.id, customerId: me };
    expect(fake.calls.map((call) => call.context)).toEqual([
      { ...context, input: { any: 'thing' }, tx },
      context,
      { ...context, tx },
    ]);
  });

  it('creates and cancels once when sent twice', async () => {
    const quoteId = addQuote();
    const key = crypto.randomUUID();
    const first = await post(quoteId, key).expect(200);
    await post(quoteId, key).expect(200);
    await post(quoteId, crypto.randomUUID()).expect(200);
    const requestId = first.body.request.id as string;
    await status().change({ requestId, to: 'cancelled' });
    await status().change({ requestId, to: 'cancelled' });
    expect(hooks()).toEqual(['create', 'cancel']);
    expect(saved).toHaveLength(1);
  });

  it('runs no hook for people without permission or for bad input', async () => {
    const quoteId = addQuote();
    await post(quoteId, crypto.randomUUID(), 'rider').expect(403);
    await post('nope', crypto.randomUUID()).expect(400);
    expect(hooks()).toEqual([]);

    const { request: made } = await requests().create({ customerId: me, quoteId });
    await expect(requests().read(made.id, crypto.randomUUID())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(hooks()).toEqual(['create']);
  });

  it('leaves another service and the other status changes alone', async () => {
    const { request: ride } = await requests().create({
      customerId: me,
      quoteId: addQuote({ serviceType: 'ride' }),
    });
    expect((await requests().read(ride.id, me)).details).toEqual({});
    const { request: parcel } = await requests().create({ customerId: me, quoteId: addQuote() });
    await status().change({ requestId: parcel.id, to: 'expired' });
    expect(hooks()).toEqual(['create']);
  });

  it('takes one extension for each service', () => {
    expect(() =>
      app.get(ServiceExtensions).register(new RecordingServiceExtension('parcel')),
    ).toThrow('already has an extension');
  });
});

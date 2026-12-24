import 'reflect-metadata';
import {
  InMemoryIdempotencyStore,
  InMemoryRequestParties,
  RecordingServiceExtension,
  type Role,
} from '@dm/contracts';
import { applyApiConventions, ProtectionModule } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ServiceRequestsModule,
  type CallerResolver,
  type RequestReader,
  type RequestStore,
  type ServiceRequest,
} from '../index.js';

// The real reader is tested against PostgreSQL in apps/api/test/request-views.int-spec.ts.
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const alice = id(1);
const bob = id(2);
const rider = id(3);
const driver = id(4);
const restaurant = id(5);
const admin = id(6);
const stranger = id(7);

const make = (n: number, customerId: string, serviceType: ServiceRequest['serviceType']) => ({
  id: id(n),
  customerId,
  serviceType,
  status: 'confirmed' as const,
  quoteId: id(n + 50),
  amount: 350,
  createdAt: `2026-12-${n}T00:00:00.000Z`,
});
const parcel = make(11, alice, 'parcel');
const food = make(12, alice, 'food');
const ride = make(13, bob, 'ride');
const all = [ride, food, parcel];

const reader: RequestReader = {
  list: async (scope, limit, offset) => {
    const seen =
      scope === 'all'
        ? all
        : all.filter((r) => r.customerId === scope.customerId || scope.requestIds.includes(r.id));
    return { requests: seen.slice(offset, offset + limit), total: seen.length };
  },
  find: async (requestId) => {
    const found = all.find((r) => r.id === requestId);
    return (
      found && {
        request: found,
        history: [
          {
            from: null,
            to: 'pending_payment',
            at: found.createdAt,
            changedBy: found.customerId,
          },
          { from: 'pending_payment', to: 'confirmed', at: found.createdAt, changedBy: null },
        ],
      }
    );
  },
};

const parties = new InMemoryRequestParties();
parties.add({ requestId: parcel.id, customerId: alice, providerId: rider });
parties.add({
  requestId: food.id,
  customerId: alice,
  providerId: rider,
  restaurantId: restaurant,
});
parties.add({ requestId: ride.id, customerId: bob, providerId: driver });

// A stand-in for sign-in: test headers name the caller and the roles.
const callers: CallerResolver = {
  resolve: async (req) => {
    const { headers } = req as { headers: Record<string, string> };
    const userId = headers['x-test-user'];
    const roles = headers['x-test-roles']?.split(',').filter(Boolean) as Role[] | undefined;
    return userId ? { userId, roles: roles ?? [] } : null;
  },
};

// The module also has POST /requests, which needs the repeat protection of task 46.
const start = async (options: Parameters<typeof ServiceRequestsModule.register>[0]) => {
  const app = await NestFactory.create(
    {
      ...ServiceRequestsModule.register(options),
      imports: [
        ProtectionModule.register({
          databaseUrl: '',
          redisUrl: '',
          store: new InMemoryIdempotencyStore(),
        }),
      ],
    },
    { logger: false, abortOnError: false },
  );
  applyApiConventions(app);
  await app.init();
  return app;
};

describe('GET /requests and /requests/{id}', () => {
  let app: INestApplication;
  let extension: RecordingServiceExtension;

  beforeEach(async () => {
    extension = new RecordingServiceExtension('parcel', { note: 'fragile' });
    app = await start({
      database: {} as RequestStore,
      reader,
      parties,
      callers,
      extensions: [extension],
    });
  });
  afterEach(() => app.close());

  const get = (path: string, user?: string, roles?: string) => {
    const call = request(app.getHttpServer()).get(`/api/v1/requests${path}`);
    if (user) call.set('x-test-user', user);
    if (roles) call.set('x-test-roles', roles);
    return call;
  };
  const listed = async (user: string, roles: string) =>
    (await get('', user, roles).expect(200)).body.data.map((r: ServiceRequest) => r.id);

  const cases: [string, string, string, ServiceRequest[]][] = [
    ['a customer', alice, 'customer', [food, parcel]],
    ['another customer', bob, 'customer', [ride]],
    ['a rider', rider, 'rider', [food, parcel]],
    ['a driver', driver, 'driver', [ride]],
    ['a restaurant', restaurant, 'restaurant', [food]],
    ['an admin', admin, 'admin', all],
    ['a customer with nothing', stranger, 'customer', []],
    ['a rider with no job', stranger, 'rider', []],
    ['another restaurant', stranger, 'restaurant', []],
  ];

  it.each(cases)('shows %s their own requests only', async (_name, user, role, seen) => {
    expect(await listed(user, role)).toEqual(seen.map((r) => r.id));
    for (const one of all) {
      const reply = await get(`/${one.id}`, user, role);
      expect(reply.status, one.serviceType).toBe(seen.includes(one) ? 200 : 404);
    }
  });

  it('does not let a part count without its role', async () => {
    // Listed as the rider and as the restaurant, but signed in without those roles.
    expect(await listed(rider, 'customer')).toEqual([]);
    expect(await listed(restaurant, 'rider')).toEqual([]);
    await get(`/${parcel.id}`, rider, 'customer').expect(404);
    await get(`/${food.id}`, restaurant, 'driver').expect(404);
    // The customer of a request, signed in with another role only.
    await get(`/${parcel.id}`, alice, 'rider').expect(404);
  });

  it('adds up the roles of one user', async () => {
    expect(await listed(rider, 'customer,rider')).toEqual([food.id, parcel.id]);
    expect(await listed(bob, 'customer,admin')).toEqual(all.map((r) => r.id));
  });

  it('answers with the request, its details and its history', async () => {
    const { body } = await get(`/${parcel.id.toUpperCase()}`, alice, 'customer').expect(200);
    expect(body).toEqual({
      request: parcel,
      details: { note: 'fragile' },
      history: [
        { from: null, to: 'pending_payment', at: parcel.createdAt },
        { from: 'pending_payment', to: 'confirmed', at: parcel.createdAt },
      ],
    });
    expect(extension.calls).toEqual([
      { hook: 'read', context: { requestId: parcel.id, customerId: alice } },
    ]);
  });

  it('names who changed the status to admins only', async () => {
    const seen = await get(`/${parcel.id}`, admin, 'admin').expect(200);
    expect(seen.body.history.map((h: { changedBy: string }) => h.changedBy)).toEqual([alice, null]);
    for (const [user, role] of [
      [alice, 'customer'],
      [rider, 'rider'],
    ] as const) {
      const reply = await get(`/${parcel.id}`, user, role).expect(200);
      expect(JSON.stringify(reply.body.history)).not.toContain('changedBy');
    }
  });

  it('does not ask for details of a request the caller may not see', async () => {
    await get(`/${parcel.id}`, bob, 'customer').expect(404);
    expect(extension.calls).toEqual([]);
  });

  it('answers the same for a hidden request and one that does not exist', async () => {
    const hidden = await get(`/${parcel.id}`, bob, 'customer').expect(404);
    const missing = await get(`/${id(99)}`, bob, 'customer').expect(404);
    expect(hidden.body).toEqual(missing.body);
  });

  it('cuts the list into pages, and takes nothing else from the query', async () => {
    const { body } = await get('?page=2&pageSize=1', alice, 'customer').expect(200);
    expect(body).toEqual({ data: [parcel], page: { page: 2, pageSize: 1, total: 2 } });
    const wider = await get(`?customerId=${bob}&scope=all`, alice, 'customer').expect(200);
    expect(wider.body.page).toEqual({ page: 1, pageSize: 20, total: 2 });
  });

  it.each(['?page=0', '?page=x', '?pageSize=101', '?pageSize=-1', '?page=1&page=2'])(
    'refuses %s',
    async (query) => {
      const reply = await get(query, alice, 'customer').expect(400);
      expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    },
  );

  it.each(['abc', '1', `${parcel.id}x`, '%00'])('refuses the id %s', async (bad) => {
    const reply = await get(`/${bad}`, alice, 'customer').expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a caller who is not signed in', async () => {
    await get('').expect(401);
    await get(`/${parcel.id}`).expect(401);
  });

  it.each(['', 'ops', 'finance', 'support', 'ops,finance,support'])(
    'refuses the roles "%s"',
    async (roles) => {
      await get('', stranger, roles).expect(403);
      await get(`/${parcel.id}`, stranger, roles).expect(403);
    },
  );

  it('shows providers and restaurants nothing until something says who serves', async () => {
    await app.close();
    app = await start({ database: {} as RequestStore, reader, callers });
    expect(await listed(rider, 'rider')).toEqual([]);
    expect(await listed(restaurant, 'restaurant')).toEqual([]);
    await get(`/${food.id}`, rider, 'rider').expect(404);
    await get(`/${food.id}`, restaurant, 'restaurant').expect(404);
    expect(await listed(alice, 'customer')).toEqual([food.id, parcel.id]);
  });
});

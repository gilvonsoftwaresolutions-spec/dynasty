import 'reflect-metadata';
import { InMemoryIdempotencyStore } from '@dm/contracts';
import type { Role } from '@dm/contracts';
import { applyApiConventions, ProtectionModule } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ServiceRequestsModule,
  type CallerResolver,
  type RequestStore,
  type StatusStore,
  type VersionedRequest,
} from '../index.js';

const id = '11111111-1111-4111-8111-111111111111';
let saved: VersionedRequest;
let actors: (string | null)[] = [];

// The real store is tested against PostgreSQL in apps/api/test/request-status.int-spec.ts.
const statuses: StatusStore = {
  find: async (requestId) => (requestId === id ? { ...saved } : undefined),
  move: async (_current, to, changedBy) => {
    actors.push(changedBy);
    saved = { ...saved, status: to, version: saved.version + 1 };
    return { ...saved };
  },
  findUnpaid: async () => [],
};
const callers: CallerResolver = {
  resolve: async (req) => {
    const role = (req as { headers: Record<string, string> }).headers['x-test-role'];
    return role ? { userId: 'staff-1', roles: [role as Role] } : null;
  },
};

// Repeat protection as the API has it (task 46), with the in-memory fake behind it.
const protection = () =>
  ProtectionModule.register({
    databaseUrl: '',
    redisUrl: '',
    store: new InMemoryIdempotencyStore(),
  });

describe('POST /admin/requests/{id}/resolve', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(
      {
        ...ServiceRequestsModule.register({ database: {} as RequestStore, statuses, callers }),
        imports: [protection()],
      },
      { logger: false },
    );
    applyApiConventions(app);
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    actors = [];
    saved = {
      id,
      customerId: 'c1',
      serviceType: 'ride',
      status: 'in_progress',
      quoteId: 'q1',
      amount: 500,
      createdAt: '2026-12-22T00:00:00Z',
      version: 4,
    };
  });

  const resolve = (body: object, role = 'ops', target = id) =>
    request(app.getHttpServer())
      .post(`/api/v1/admin/requests/${target}/resolve`)
      .set('x-test-role', role)
      .send(body);

  it('ends a stuck request once, recording who did it', async () => {
    const reply = await resolve({ outcome: 'failed' }).expect(200);
    expect(reply.body.request).toMatchObject({ id, status: 'failed', version: 5 });
    await resolve({ outcome: 'failed' }).expect(200);
    expect(actors).toEqual(['staff-1']);
    const second = await resolve({ outcome: 'cancelled' }).expect(409);
    expect(second.body.error.code).toBe('INVALID_STATE');
  });

  it.each(['', 'customer', 'rider', 'driver', 'restaurant', 'admin', 'finance', 'support'])(
    'refuses the role "%s"',
    async (role) => {
      await resolve({ outcome: 'failed' }, role).expect(role ? 403 : 401);
      expect(actors).toEqual([]);
    },
  );

  it.each([
    {},
    { outcome: 'completed' },
    { outcome: 'confirmed' },
    { outcome: 5 },
    { outcome: 'failed', status: 'completed' },
  ])('refuses %j', async (body) => {
    const reply = await resolve(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(actors).toEqual([]);
  });

  it('refuses a bad or unknown id', async () => {
    await resolve({ outcome: 'failed' }, 'ops', 'abc').expect(400);
    await resolve({ outcome: 'failed' }, 'ops', '22222222-2222-4222-8222-222222222222').expect(404);
  });
});

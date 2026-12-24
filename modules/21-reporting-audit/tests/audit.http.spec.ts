import 'reflect-metadata';
import { applyApiConventions } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuditModule, type AuditFilter, type AuditSearch } from '../index.js';
import type { CallerResolver } from '../presentation/admin.guard.js';

// The real search is tested in apps/api/test/audit.int-spec.ts.
const asked: { filter: AuditFilter; page: { page: number; pageSize: number } }[] = [];
const search: AuditSearch = {
  search: async (filter, page) => {
    asked.push({ filter, page });
    return { entries: [], total: 0 };
  },
};
const callers: CallerResolver = {
  resolve: async (req) => {
    const role = (req as { headers: Record<string, string> }).headers['x-test-role'];
    return role ? { userId: 'u1', roles: [role as 'admin'] } : null;
  },
};
const url = '/api/v1/admin/audit';

let app: INestApplication;
beforeAll(async () => {
  app = await NestFactory.create(AuditModule.register({ database: search, callers }), {
    logger: false,
  });
  applyApiConventions(app);
  await app.init();
});
afterAll(() => app.close());
beforeEach(() => {
  asked.length = 0;
});

const get = (query = '', role = 'admin') =>
  request(app.getHttpServer()).get(`${url}${query}`).set('x-test-role', role);

describe('GET /admin/audit', () => {
  it('answers an admin with a page that is not to be cached', async () => {
    const reply = await get().expect(200);
    expect(reply.body).toEqual({ data: [], page: { page: 1, pageSize: 20, total: 0 } });
    expect(reply.headers['cache-control']).toBe('no-store');
  });

  it('passes on every filter', async () => {
    const actorId = '00000000-0000-4000-8000-000000000001';
    await get(
      `?actorId=${actorId}&action=role.changed&entityType=user&entityId=abc` +
        '&from=2026-12-01T00:00:00%2B03:00&to=2026-12-02T00:00:00Z&page=2&pageSize=5',
    ).expect(200);
    expect(asked[0]!.filter).toEqual({
      actorId,
      action: 'role.changed',
      entityType: 'user',
      entityId: 'abc',
      from: new Date('2026-11-30T21:00:00Z'),
      to: new Date('2026-12-02T00:00:00Z'),
    });
    expect(asked[0]!.page).toMatchObject({ page: 2, pageSize: 5 });
  });

  it('refuses a caller who is not signed in', async () => {
    const reply = await request(app.getHttpServer()).get(url).expect(401);
    expect(reply.body.error.code).toBe('NOT_SIGNED_IN');
    expect(asked).toEqual([]);
  });

  it.each(['customer', 'rider', 'driver', 'restaurant', 'ops', 'finance', 'support'])(
    'refuses %s',
    async (role) => {
      const reply = await get('', role).expect(403);
      expect(reply.body.error.code).toBe('FORBIDDEN');
      expect(asked).toEqual([]);
    },
  );

  it.each([
    'actorId=me',
    'action=Role%20Changed',
    `action=${'a'.repeat(101)}`,
    'entityType=',
    'entityId=',
    `entityId=${'a'.repeat(201)}`,
    'from=yesterday',
    'from=2026-12-01',
    'from=2026-02-30T00:00:00Z',
    'to=2026-12-01T00:00:00',
    'from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z',
    'action=a&action=b',
    'page=0',
    'pageSize=101',
    'sort=asc',
    'actor_id=x',
  ])('refuses ?%s', async (query) => {
    const reply = await get(`?${query}`).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(asked).toEqual([]);
  });

  it.each(['post', 'put', 'patch', 'delete'] as const)('has no %s', async (method) => {
    await request(app.getHttpServer())[method](url).set('x-test-role', 'admin').expect(404);
  });
});

import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { applyApiConventions } from '@dm/platform';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ServiceCatalogueModule, type CallerResolver, type CatalogueStore } from '../index.js';

// The real store and the seed are tested in apps/api/test/service-catalogue.int-spec.ts.
const store: CatalogueStore = { list: async () => [] };
const url = '/api/v1/admin/services';

// A stand-in for sign-in: the test header names the caller's role.
const callers: CallerResolver = {
  resolve: async (req) => {
    const role = (req as { headers: Record<string, string> }).headers['x-test-role'];
    return role ? { userId: 'u1', roles: [role as 'admin'] } : null;
  },
};

async function start(options: { callers?: CallerResolver }): Promise<INestApplication> {
  const app = await NestFactory.create(
    ServiceCatalogueModule.register({ database: store, ...options }),
    { logger: false },
  );
  applyApiConventions(app);
  await app.init();
  return app;
}

describe('GET /admin/services', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await start({ callers });
  });
  afterAll(() => app.close());
  const get = (path = url) => request(app.getHttpServer()).get(path);

  it('answers an admin', async () => {
    const reply = await get().set('x-test-role', 'admin').expect(200);
    expect(reply.body).toEqual({ data: [] });
  });

  it('refuses a caller who is not signed in', async () => {
    const reply = await get().expect(401);
    expect(reply.body.error.code).toBe('NOT_SIGNED_IN');
  });

  it.each(['customer', 'rider', 'driver', 'restaurant', 'ops', 'finance', 'support'])(
    'refuses %s',
    async (role) => {
      const reply = await get().set('x-test-role', role).expect(403);
      expect(reply.body.error.code).toBe('FORBIDDEN');
    },
  );

  it('refuses anything asked for in the address', async () => {
    const reply = await get(`${url}?active=true`).set('x-test-role', 'admin').expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses everyone until real sign-in is connected', async () => {
    const closed = await start({});
    await request(closed.getHttpServer()).get(url).set('x-test-role', 'admin').expect(401);
    await closed.close();
  });
});

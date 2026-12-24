import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { applyApiConventions } from '@dm/platform';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  NotificationsModule,
  type Caller,
  type CallerResolver,
  type TemplateStore,
} from '../index.js';

const url = '/api/v1/admin/notification-templates';
const template = {
  event: 'request.confirmed',
  audience: 'customer',
  channel: 'push',
  subject: 'Confirmed',
  body: 'Order {{orderNumber}} is confirmed.',
};

let saved: unknown[] = [];
const store: TemplateStore = {
  list: async () => ({ rows: [], total: 0 }),
  save: async (input, updatedBy) => {
    saved.push({ input, updatedBy });
    return { ...input, version: 1, updatedAt: '2026-12-22T00:00:00.000Z' };
  },
};

// A stand-in for sign-in: the test header names the caller's role.
const callers: CallerResolver = {
  resolve: async (req) => {
    const role = (req as { headers: Record<string, string> }).headers['x-test-role'];
    return role ? { userId: 'u1', roles: [role as Caller['roles'][number]] } : null;
  },
};

async function start(options: { callers?: CallerResolver }): Promise<INestApplication> {
  const app = await NestFactory.create(
    NotificationsModule.register({ database: store, ...options }),
    { logger: false },
  );
  applyApiConventions(app);
  await app.init();
  return app;
}

describe('admin template addresses', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await start({ callers });
  });
  afterAll(() => app.close());
  beforeEach(() => {
    saved = [];
  });
  const http = () => request(app.getHttpServer());

  it('asks callers who are not signed in to sign in, even with bad input', async () => {
    await http().get(url).expect(401);
    await http().put(url).send(template).expect(401);
    await http().put(url).send({ nonsense: true }).expect(401);
    expect(saved).toEqual([]);
  });

  it.each(['customer', 'rider', 'driver', 'restaurant', 'ops', 'finance', 'support'])(
    'refuses the %s role',
    async (role) => {
      await http().get(url).set('x-test-role', role).expect(403);
      await http().put(url).set('x-test-role', role).send(template).expect(403);
      expect(saved).toEqual([]);
    },
  );

  it('lets an admin save and records who did it', async () => {
    const response = await http().put(url).set('x-test-role', 'admin').send(template).expect(200);
    expect(response.body).toMatchObject({
      ...template,
      variables: ['recipientName', 'orderNumber'],
    });
    expect(saved).toEqual([{ input: template, updatedBy: 'u1' }]);
  });

  it('fails a missing blank at save time and writes nothing', async () => {
    const response = await http()
      .put(url)
      .set('x-test-role', 'admin')
      .send({ ...template, body: 'You paid {{amount}}' })
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_FAILED');
    expect(response.body.error.details.fields.body).toContain('amount');
    expect(saved).toEqual([]);
  });

  it('refuses bad filters and page numbers', async () => {
    for (const query of ['event=nope', 'channel=fax', 'audience=a&audience=b', 'pageSize=0']) {
      await http().get(`${url}?${query}`).set('x-test-role', 'admin').expect(400);
    }
    await http().get(`${url}?channel=sms`).set('x-test-role', 'admin').expect(200);
  });

  it('refuses everyone until a sign-in is connected', async () => {
    const closed = await start({});
    await request(closed.getHttpServer()).get(url).set('x-test-role', 'admin').expect(401);
    await request(closed.getHttpServer()).put(url).send(template).expect(401);
    await closed.close();
  });
});

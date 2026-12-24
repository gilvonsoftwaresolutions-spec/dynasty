import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { SEED_TEMPLATES } from '@dm/m16-notifications';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_templates_${process.pid}`;
const url = '/api/v1/admin/notification-templates';
const admin = '00000000-0000-4000-8000-000000000001';
const template = {
  event: 'request.confirmed',
  audience: 'customer',
  channel: 'push',
  subject: 'Confirmed',
  body: 'Order {{orderNumber}} is on.',
};

describe('notification templates in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  let app: INestApplication;

  const rows = async () =>
    (await db.query('SELECT * FROM notification_templates ORDER BY event_name, audience, channel'))
      .rows;
  const rowFor = async () =>
    (await rows()).filter(
      (r) =>
        r.event_name === template.event &&
        r.audience === template.audience &&
        r.channel === template.channel,
    );

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of ['0005_users_and_login_events', '0014_roles_and_permissions']) {
      const tables = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(tables, 'utf8'));
    }
    await db.query(
      readFileSync(
        new URL('../../../db/migrations/0003_notification_templates.sql', import.meta.url),
        'utf8',
      ),
    );
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp({ ...config, DATABASE_URL: address.href }, undefined, {
      resolve: async () => ({ userId: admin, roles: ['admin'] }),
    });
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  const http = () => request(app.getHttpServer());

  it('is seeded with exactly the templates Module 16 defines', async () => {
    const stored = (await rows()).map((r) =>
      JSON.stringify([r.event_name, r.audience, r.channel, r.subject, r.body]),
    );
    const defined = SEED_TEMPLATES.map((t) =>
      JSON.stringify([t.event, t.audience, t.channel, t.subject, t.body]),
    );
    expect(stored.sort()).toEqual(defined.sort());
  });

  it('lists in pages and filters', async () => {
    const page = await http().get(`${url}?pageSize=5&page=2`).expect(200);
    expect(page.body.page).toEqual({ page: 2, pageSize: 5, total: SEED_TEMPLATES.length });
    expect(page.body.data).toHaveLength(5);
    const one = await http().get(`${url}?event=sos.created&channel=sms`).expect(200);
    expect(one.body.page.total).toBe(2);
  });

  it('changes the wording once, however often the same request is sent', async () => {
    const total = (await rows()).length;
    const first = await http().put(url).send(template).expect(200);
    const second = await http().put(url).send(template).expect(200);
    expect(second.body).toEqual(first.body);
    expect(first.body.version).toBe(2);
    expect(await rowFor()).toMatchObject([{ body: template.body, updated_by: admin, version: 2 }]);
    expect(await rows()).toHaveLength(total);
  });

  it('keeps one row when the same new template arrives many times at once', async () => {
    await db.query('DELETE FROM notification_templates WHERE event_name = $1', [template.event]);
    const replies = await Promise.all(
      Array.from({ length: 8 }, () => http().put(url).send(template)),
    );
    expect(replies.map((r) => r.status)).toEqual(Array(8).fill(200));
    expect(await rowFor()).toMatchObject([{ version: 1 }]);
  });

  it('leaves the stored text alone when a save is refused', async () => {
    const before = await rowFor();
    await http()
      .put(url)
      .send({ ...template, body: '{{amount}}' })
      .expect(400);
    expect(await rowFor()).toEqual(before);
  });

  it('is protected by the database too', async () => {
    await expect(
      db.query(`INSERT INTO notification_templates (event_name, audience, channel, subject, body)
                VALUES ('x', 'self', 'sms', 'a subject', 'b')`),
    ).rejects.toThrow(/subject_by_channel/);
  });
});

import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
const config = loadConfig();
const schema = `test_catalogue_${process.pid}`;
const migration = readFileSync(
  new URL('../../../db/migrations/0006_service_catalogue.sql', import.meta.url),
  'utf8',
);
/** The seeding statements alone, to run them again. */
const seed = migration
  .replace(/--.*$/gm, '')
  .split(';')
  .filter((statement) => statement.trim().startsWith('INSERT'));
const defaults = {
  offerTimeoutSeconds: 30,
  maxOffers: 5,
  paymentWindowMinutes: 15,
  providerLocationStaleAfterSeconds: 120,
};

describe('service catalogue in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  let app: INestApplication;

  beforeAll(async () => {
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of ['0005_users_and_login_events', '0014_roles_and_permissions']) {
      const tables = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(tables, 'utf8'));
    }
    await db.query(migration);
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp({ ...config, DATABASE_URL: address.href }, undefined, {
      resolve: async () => ({ userId: '00000000-0000-4000-8000-000000000001', roles: ['admin'] }),
    });
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
  });
  const list = async () =>
    (await request(app.getHttpServer()).get('/api/v1/admin/services').expect(200)).body.data;

  it('lists parcel, food and ride, all off, with the default limits', async () => {
    const services = await list();
    expect(services.map((s: { type: string }) => s.type)).toEqual(['parcel', 'food', 'ride']);
    for (const service of services) {
      expect(service).toMatchObject({ active: false, settings: defaults });
    }
  });

  it('can be seeded again without new rows or lost changes', async () => {
    await db.query(
      `UPDATE service_settings SET is_active = true, max_offers = 9 WHERE service_type = 'food'`,
    );
    const before = await list();
    expect(seed).toHaveLength(2);
    for (const statement of [...seed, ...seed]) await db.query(statement);
    expect(await list()).toEqual(before);
    expect((await db.query('SELECT * FROM service_types')).rowCount).toBe(3);
    expect((await db.query('SELECT * FROM service_settings')).rowCount).toBe(3);
  });

  it('refuses unknown services and limits that are not positive', async () => {
    await expect(db.query(`INSERT INTO service_types VALUES ('taxi', 'Taxi')`)).rejects.toThrow();
    for (const column of Object.keys(defaults)) {
      const name = column.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
      await expect(db.query(`UPDATE service_settings SET ${name} = 0`)).rejects.toThrow(/check/);
    }
  });
});

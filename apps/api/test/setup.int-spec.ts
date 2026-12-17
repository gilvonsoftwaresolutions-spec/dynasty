import { readFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import { Redis } from 'ioredis';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL and Redis running, and a migrated database.
const config = loadConfig();

describe('setup', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp(config);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('serves the health check named in the API contract', async () => {
    const contract = JSON.parse(
      readFileSync(new URL('../../../packages/contracts/openapi.json', import.meta.url), 'utf8'),
    ) as { paths: Record<string, unknown> };

    for (const path of Object.keys(contract.paths)) {
      await request(app.getHttpServer()).get(path).expect(200);
    }
  });

  it('reaches PostgreSQL with PostGIS', async () => {
    const client = new pg.Client({ connectionString: config.DATABASE_URL });
    await client.connect();
    try {
      const result = await client.query('SELECT postgis_version()');
      expect(result.rowCount).toBe(1);
    } finally {
      await client.end();
    }
  });

  it('reaches Redis', async () => {
    const redis = new Redis(config.REDIS_URL);
    try {
      expect(await redis.ping()).toBe('PONG');
    } finally {
      redis.disconnect();
    }
  });
});

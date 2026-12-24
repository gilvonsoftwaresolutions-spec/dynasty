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

  it('serves every GET address the API contract marks as built', async () => {
    const contract = JSON.parse(
      readFileSync(new URL('../../../packages/contracts/openapi.json', import.meta.url), 'utf8'),
    ) as {
      paths: Record<string, { get?: { 'x-implemented'?: boolean; 'x-roles'?: string[] } }>;
    };

    // The contract lists every planned address. Only those with "x-implemented": true exist yet.
    const built = Object.entries(contract.paths).filter(
      ([, item]) => item.get?.['x-implemented'] === true,
    );
    expect(built.map(([path]) => path)).toContain('/api/v1/health');
    for (const [path, item] of built) {
      // Without signing in: public addresses answer, all others refuse.
      const open = item.get!['x-roles']?.includes('public');
      const url = path.replace(/\{\w+\}/g, '00000000-0000-4000-8000-000000000000');
      await request(app.getHttpServer())
        .get(url)
        .expect(open ? 200 : 401);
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

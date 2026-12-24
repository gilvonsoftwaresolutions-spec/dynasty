import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';

// Needs PostgreSQL. Works in its own schema and folder, so it never touches existing data.
const config = loadConfig();
const schema = `test_files_${process.pid}`;
const userId = '00000000-0000-4000-8000-000000000001';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);

describe('files in PostgreSQL', () => {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  let app: INestApplication;
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dm-files-'));
    await db.connect();
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`SET search_path = ${schema}`);
    for (const name of [
      '0004_idempotency_keys',
      '0008_files',
      '0005_users_and_login_events',
      '0014_roles_and_permissions',
    ]) {
      const file = new URL(`../../../db/migrations/${name}.sql`, import.meta.url);
      await db.query(readFileSync(file, 'utf8'));
    }
    const address = new URL(config.DATABASE_URL);
    address.searchParams.set('options', `-c search_path=${schema}`);
    app = await createApp(
      { ...config, DATABASE_URL: address.href, FILES_DIR: directory },
      undefined,
      { resolve: async () => ({ userId, roles: ['rider'] }) },
    );
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.end();
    await rm(directory, { recursive: true, force: true });
  });

  const upload = () =>
    request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Idempotency-Key', randomUUID())
      .attach('file', png, { filename: 'id.png', contentType: 'image/png' });

  it('answers a repeated upload from its key', async () => {
    const key = randomUUID();
    const send = () => upload().set('Idempotency-Key', key);
    const first = await send().expect(200);
    const again = await send().expect(200);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('keeps one record and one file when the same upload arrives many times at once', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, upload));
    expect(replies.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(new Set(replies.map((r) => r.body.file.id)).size).toBe(1);

    const { rows } = await db.query('SELECT * FROM files');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ owner_id: userId, content_type: 'image/png', size_bytes: 9 });
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    expect(entries.filter((e) => e.isFile()).map((e) => e.name)).toEqual([rows[0].id]);

    const link = await request(app.getHttpServer())
      .get(`/api/v1/files/${rows[0].id}/url`)
      .expect(200);
    const download = await request(app.getHttpServer()).get(link.body.url).expect(200);
    expect(download.body).toEqual(png);
  });
});

// Needs PostgreSQL and Redis. Works in its own throw-away schema.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { createPool } from './database.js';
import { PgIdempotencyStore } from './idempotency.js';
import { RedisRateCounter } from './rate-limit.js';

const config = loadConfig();
const schema = `test_idempotency_${process.pid}`;
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const pool = createPool(address.href);
const admin = new pg.Client({ connectionString: config.DATABASE_URL });

beforeAll(async () => {
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.query(`SET search_path = ${schema}`);
  await admin.query(
    readFileSync(new URL('../db/migrations/0004_idempotency_keys.sql', import.meta.url), 'utf8'),
  );
  await admin.query('CREATE TABLE things (name text)');
});
afterAll(async () => {
  await pool.end();
  await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
});

describe('PgIdempotencyStore with the database', () => {
  const store = new PgIdempotencyStore(pool);
  const count = async () => (await admin.query('SELECT * FROM things')).rowCount;

  // The IdempotencyStore contract, as the fake is tested for it.
  it('keeps keys and scopes apart, and refuses an empty key', async () => {
    let runs = 0;
    const run = async () => ++runs;
    const first = await store.execute('create-request', 'key-1', run);
    expect(first).toEqual({ result: 1, replayed: false });
    expect(await store.execute('create-request', 'key-1', run)).toEqual({
      result: 1,
      replayed: true,
    });
    await store.execute('create-request', 'key-2', run);
    await store.execute('create-payment', 'key-1', run);
    expect(runs).toBe(3);
    await expect(store.execute('create-request', '  ', run)).rejects.toThrow();
  });

  it('writes once for many copies at once', async () => {
    const replies = await Promise.all(
      Array.from({ length: 8 }, () =>
        store.execute('s', 'same', async (tx) => {
          await tx.query(`INSERT INTO things VALUES ('a')`);
          return { ok: true };
        }),
      ),
    );
    expect(replies.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await count()).toBe(1);
  });

  it('saves neither the key nor the write when the operation fails', async () => {
    const before = await count();
    await expect(
      store.execute('s', 'fails', async (tx) => {
        await tx.query(`INSERT INTO things VALUES ('b')`);
        throw new Error('stop');
      }),
    ).rejects.toThrow('stop');
    expect(await count()).toBe(before);
    expect(await store.execute('s', 'fails', async () => 2)).toEqual({
      result: 2,
      replayed: false,
    });
  });

  it('refuses a different request and reuses an expired key', async () => {
    await store.execute('s', 'f', async () => 1, 'one');
    await expect(store.execute('s', 'f', async () => 2, 'two')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await admin.query(`UPDATE idempotency_keys SET expires_at = now() WHERE key = 'f'`);
    expect(await store.execute('s', 'f', async () => 2, 'two')).toEqual({
      result: 2,
      replayed: false,
    });
  });

  it('tells a repeat to try later when the first is slow', async () => {
    const impatient = new PgIdempotencyStore(pool, { waitMs: 100 });
    let release!: () => void;
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    const first = impatient.execute('s', 'slow', () => {
      started();
      return new Promise<void>((resolve) => (release = resolve));
    });
    await running;
    await expect(impatient.execute('s', 'slow', async () => {})).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    release();
    expect(await first).toEqual({ result: undefined, replayed: false });
  });
});

describe('RedisRateCounter', () => {
  it('shares one expiring count', async () => {
    const counters = [1, 2].map(() => new RedisRateCounter(config.REDIS_URL, 'test-rate:'));
    const key = randomUUID();
    const one = await counters[0]!.hit(key, 1);
    const two = await counters[1]!.hit(key, 1);
    expect([one.count, two.count]).toEqual([1, 2]);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await counters[0]!.hit(key, 1)).count).toBe(1);
    counters.forEach((c) => c.close());
  });
});

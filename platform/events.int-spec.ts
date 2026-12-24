// Task 220 against real PostgreSQL and Redis. Uses its own schema and queue, then removes both.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createEnvelope, type EventEnvelope } from '@dm/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisCache } from './cache.js';
import { loadConfig } from './config.js';
import { consumeOnce, type EventConsumer } from './consumer.js';
import { currentRequestId, runWithRequestId } from './context.js';
import { createPool, inTransaction } from './database.js';
import { publishEvent } from './events.js';
import { OutboxDispatcher } from './outbox.js';
import { createEventQueue, createEventWorker } from './queue.js';
import { createSystemChecks } from './system-checks.js';

const config = loadConfig();
const run = randomUUID().replaceAll('-', '');
const schema = `test_${run}`;

const newEvent = () =>
  createEnvelope({
    id: randomUUID(),
    type: 'user.registered',
    occurredAt: new Date().toISOString(),
    correlationId: 'abc',
    payload: { n: 1 },
  });

/** The same database, looking at this test's tables. */
function withSchema(url: string): string {
  const copy = new URL(url);
  copy.searchParams.set('options', `-c search_path=${schema}`);
  return copy.href;
}

async function until(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out');
}

describe('outbox and consumers', () => {
  let admin: pg.Pool;
  let pool: pg.Pool;

  const count = async (sql: string) =>
    Number((await pool.query(`SELECT count(*) AS n FROM ${sql}`)).rows[0].n);
  const unpublished = () => count('outbox_events WHERE published_at IS NULL');
  const save = (event: EventEnvelope) => inTransaction(pool, (tx) => publishEvent(tx, event));
  const effect: EventConsumer['handle'] = async (event, tx) => {
    await tx.query('INSERT INTO effects (event_id) VALUES ($1)', [event.id]);
  };

  beforeAll(async () => {
    admin = createPool(config.DATABASE_URL);
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = createPool(config.DATABASE_URL, { options: `-c search_path=${schema}` });
    const migration = '../db/migrations/0002_outbox_and_consumed_events.sql';
    await pool.query(readFileSync(new URL(migration, import.meta.url), 'utf8'));
    await pool.query('CREATE TABLE effects (event_id uuid NOT NULL)');
  });
  beforeEach(() => pool.query('TRUNCATE outbox_events, consumed_events, effects'));
  afterAll(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });

  it('saves the event only if the change is saved', async () => {
    const failing = inTransaction(pool, async (tx) => {
      await publishEvent(tx, newEvent());
      throw new Error('business change failed');
    });
    await expect(failing).rejects.toThrow('business change failed');
    expect(await count('outbox_events')).toBe(0);
  });

  it('saves the same event once', async () => {
    const event = newEvent();
    expect(await save(event)).toBe(true);
    expect(await save(event)).toBe(false);
    expect(await count('outbox_events')).toBe(1);
  });

  it('keeps events while the queue is down', async () => {
    await save(newEvent());
    const down = new OutboxDispatcher(pool, async () => {
      throw new Error('Redis is down');
    });
    await expect(down.dispatchOnce()).rejects.toThrow('Redis is down');
    expect(await unpublished()).toBe(1);
  });

  it('survives a crash between commit and publish, and delivers once', async () => {
    const event = newEvent();
    await save(event); // Committed; the process "dies" before publishing.

    const name = `test-${run}`;
    const queue = createEventQueue(config.REDIS_URL, name);
    const worker = createEventWorker(
      config.REDIS_URL,
      pool,
      [{ name: 'test', types: ['user.registered'], handle: effect }],
      name,
    );
    try {
      // A second crash: the queue has the event but the row was never marked.
      const crashing = new OutboxDispatcher(pool, async (events) => {
        await queue.publish(events);
        throw new Error('crash');
      });
      await expect(crashing.dispatchOnce()).rejects.toThrow('crash');
      await until(async () => (await count('effects')) === 1);
      expect(await unpublished()).toBe(1);

      // After the restart the same event is sent again.
      await queue.queue.obliterate({ force: true }); // So the queue cannot hide the repeat.
      const restarted = new OutboxDispatcher(pool, (events) => queue.publish(events));
      expect(await restarted.dispatchOnce()).toBe(1);
      await until(async () => (await queue.queue.getCompletedCount()) === 1);

      expect(await count('effects')).toBe(1);
      expect(await unpublished()).toBe(0);
      const job = await queue.queue.getJob(event.id);
      expect(job?.data).toEqual(event);
    } finally {
      await worker.close();
      await queue.queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('has one effect when two copies arrive at the same moment', async () => {
    const event = newEvent();
    const deliver = () => consumeOnce(pool, 'test', event.id, (tx) => effect(event, tx));
    const results = await Promise.all([deliver(), deliver()]);
    expect(results.sort()).toEqual([false, true]);
    expect(await count('effects')).toBe(1);
  });

  it('can try again after a consumer fails, leaving nothing half done', async () => {
    const event = newEvent();
    const failing = consumeOnce(pool, 'test', event.id, async (tx) => {
      await effect(event, tx);
      throw new Error('handler failed');
    });
    await expect(failing).rejects.toThrow('handler failed');
    expect(await count('effects')).toBe(0);
    expect(await consumeOnce(pool, 'test', event.id, (tx) => effect(event, tx))).toBe(true);
    expect(await count('effects')).toBe(1);
  });

  it('carries the request id into the event and on to the consumer', async () => {
    const requestId = randomUUID();
    const { correlationId: _, ...event } = newEvent();
    await runWithRequestId(requestId, () => save(event));

    const name = `trace-${run}`;
    const queue = createEventQueue(config.REDIS_URL, name);
    let seen: string | undefined;
    const worker = createEventWorker(
      config.REDIS_URL,
      pool,
      [
        {
          name: 'trace',
          types: ['user.registered'],
          handle: async () => void (seen = currentRequestId()),
        },
      ],
      name,
    );
    try {
      await new OutboxDispatcher(pool, (events) => queue.publish(events)).dispatchOnce();
      await until(async () => seen !== undefined);
      expect(seen).toBe(requestId);
    } finally {
      await worker.close();
      await queue.queue.obliterate({ force: true });
      await queue.close();
    }
  });

  it('reports events that are stuck or newly failed', async () => {
    const name = `checks-${run}`;
    const system = createSystemChecks(
      { ...config, API_HEALTH_URL: undefined, DATABASE_URL: withSchema(config.DATABASE_URL) },
      name,
    );
    const healthy = async () => Promise.all(system.checks.map((check) => check.healthy()));
    try {
      expect(await healthy()).toEqual([true, true, true, true, true]);
      await save(newEvent());
      await pool.query(`UPDATE outbox_events SET created_at = now() - interval '6 minutes'`);
      expect(await healthy()).toEqual([true, true, false, true, true]);
    } finally {
      await system.close();
    }
  });

  it('caches values with an expiry', async () => {
    const cache = new RedisCache(config.REDIS_URL, `test-${run}:`);
    try {
      await cache.set('a', { n: 1 }, 60);
      expect(await cache.get('a')).toEqual({ n: 1 });
      await cache.delete('a');
      expect(await cache.get('a')).toBeUndefined();
      await expect(cache.set('a', 1, 0)).rejects.toThrow('ttlSeconds');
    } finally {
      cache.close();
    }
  });
});

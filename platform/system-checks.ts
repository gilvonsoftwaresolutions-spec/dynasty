// Module 22 (task 223): what the monitor looks at.
import { Queue } from 'bullmq';
import type { AppConfig } from './config.js';
import { createPool } from './database.js';
import type { Check } from './monitor.js';
import { createRedis, EVENTS_QUEUE } from './queue.js';

/** Waiting longer than this to be queued means publishing is stuck. */
const OUTBOX_LIMIT_MINUTES = 5;

export function createSystemChecks(config: AppConfig, queueName = EVENTS_QUEUE) {
  const pool = createPool(config.DATABASE_URL, { max: 1, connectionTimeoutMillis: 4000 });
  const redis = createRedis(config.REDIS_URL, { maxRetriesPerRequest: 1, commandTimeout: 4000 });
  const queue = new Queue(queueName, { connection: redis });
  queue.on('error', () => {});
  let failedSeen = 0;

  const checks: Check[] = [
    {
      name: 'database',
      message: 'The database is not answering',
      healthy: async () => (await pool.query('SELECT 1')).rowCount === 1,
    },
    {
      name: 'redis',
      message: 'Redis is not answering',
      healthy: async () => (await redis.ping()) === 'PONG',
    },
    {
      name: 'outbox',
      message: 'Events are stuck and not being published',
      healthy: async () => {
        const { rows } = await pool.query(
          `SELECT 1 FROM outbox_events WHERE published_at IS NULL
           AND created_at < now() - make_interval(mins => $1) LIMIT 1`,
          [OUTBOX_LIMIT_MINUTES],
        );
        return rows.length === 0;
      },
    },
    {
      name: 'failed-events',
      message: 'Events have failed. See the failed list of the events queue',
      healthy: async () => {
        const failed = await queue.getFailedCount();
        const grew = failed > failedSeen;
        failedSeen = failed;
        return !grew;
      },
    },
    {
      name: 'api',
      message: 'The API is not answering its health check',
      healthy: async () => {
        if (!config.API_HEALTH_URL) return true;
        const response = await fetch(config.API_HEALTH_URL, { signal: AbortSignal.timeout(4000) });
        return response.ok;
      },
    },
  ];

  return {
    checks,
    async close(): Promise<void> {
      await queue.close();
      redis.disconnect();
      await pool.end();
    },
  };
}

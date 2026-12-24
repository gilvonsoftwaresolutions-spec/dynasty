// Module 22 (task 220): the background queue for events, kept in Redis by BullMQ.
import { Logger } from '@nestjs/common';
import { DomainError, type EventEnvelope } from '@dm/contracts';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis, type RedisOptions } from 'ioredis';
import type pg from 'pg';
import { runWithRequestId } from './context.js';
import { assertUniqueNames, deliverEvent, type EventConsumer } from './consumer.js';

export const EVENTS_QUEUE = 'events';

const PUBLISH_TIMEOUT_MS = 5000;

export function createRedis(url: string, options: RedisOptions = {}): Redis {
  const redis = new Redis(url, options);
  redis.on('error', (error) => new Logger('Redis').warn(`Connection problem (${error.name})`));
  return redis;
}

export function createEventQueue(redisUrl: string, name = EVENTS_QUEUE) {
  const connection = createRedis(redisUrl, { maxRetriesPerRequest: 1 });
  const queue = new Queue(name, { connection });
  queue.on('error', () => {}); // Already logged by the connection.

  return {
    queue,
    async publish(events: EventEnvelope[]): Promise<void> {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Queue did not answer')), PUBLISH_TIMEOUT_MS);
      });
      const add = queue.addBulk(
        events.map((event) => ({
          name: event.type,
          data: event,
          opts: {
            jobId: event.id, // The same event is not queued twice.
            attempts: 10,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: { age: 24 * 60 * 60 },
            removeOnFail: false, // Kept so it can be looked at and retried.
          },
        })),
      );
      try {
        await Promise.race([add, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
    async close(): Promise<void> {
      await queue.close();
      connection.disconnect();
    },
  };
}

export function createEventWorker(
  redisUrl: string,
  pool: pg.Pool,
  consumers: readonly EventConsumer[],
  name = EVENTS_QUEUE,
) {
  assertUniqueNames(consumers);
  const logger = new Logger('EventWorker');
  const connection = createRedis(redisUrl, { maxRetriesPerRequest: null });
  const worker = new Worker(
    name,
    async (job) => {
      // The id of the request that caused the event, so both sides' logs can be matched.
      const data = job.data as { id?: string; correlationId?: string } | null;
      const requestId = data?.correlationId ?? data?.id ?? String(job.id);
      try {
        await runWithRequestId(requestId, async () => {
          await deliverEvent(pool, consumers, job.data);
          logger.log('Event handled', { eventId: job.id, type: job.name });
        });
      } catch (error) {
        // A badly formed event will never succeed, so it is not retried.
        if (error instanceof DomainError && error.code === 'VALIDATION_FAILED') {
          throw new UnrecoverableError(error.message);
        }
        throw error;
      }
    },
    { connection },
  );
  worker.on('error', () => {});
  worker.on('failed', (job, error) =>
    logger.error(`Event ${job?.id} (${job?.name}) failed (${error.name})`),
  );

  return {
    worker,
    async close(): Promise<void> {
      await worker.close();
      connection.disconnect();
    },
  };
}

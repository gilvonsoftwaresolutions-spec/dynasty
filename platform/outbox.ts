// Module 22 (task 220): moves saved events from the outbox table to the queue.
import { Logger } from '@nestjs/common';
import type { EventEnvelope, EventName } from '@dm/contracts';
import type pg from 'pg';
import { inTransaction } from './database.js';

export type PublishEvents = (events: EventEnvelope[]) => Promise<void>;

export class OutboxDispatcher {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> = Promise.resolve();
  private stopped = true;

  constructor(
    private readonly pool: pg.Pool,
    private readonly publish: PublishEvents,
    private readonly options: { batchSize?: number; intervalMs?: number } = {},
  ) {}

  /**
   * Publishes one batch and returns its size. Rows are marked only after the queue has them, so a
   * crash in between sends them again (never loses them). Locked rows are skipped, so several
   * workers can run side by side.
   */
  dispatchOnce(): Promise<number> {
    return inTransaction(this.pool, async (tx) => {
      const { rows } = await tx.query(
        `SELECT id, type, version, occurred_at, correlation_id, payload FROM outbox_events
         WHERE published_at IS NULL ORDER BY seq LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [this.options.batchSize ?? 100],
      );
      if (rows.length === 0) return 0;
      const events = rows.map((row): EventEnvelope => {
        const event: EventEnvelope = {
          id: row['id'] as string,
          type: row['type'] as EventName,
          version: row['version'] as number,
          occurredAt: (row['occurred_at'] as Date).toISOString(),
          payload: row['payload'] as Record<string, unknown>,
        };
        if (row['correlation_id']) event.correlationId = row['correlation_id'] as string;
        return event;
      });
      await this.publish(events);
      await tx.query('UPDATE outbox_events SET published_at = now() WHERE id = ANY($1::uuid[])', [
        events.map((event) => event.id),
      ]);
      return events.length;
    });
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const tick = () => {
      this.running = this.dispatchOnce()
        .catch((error: unknown) => {
          const name = error instanceof Error ? error.name : typeof error;
          this.logger.error(`Could not publish events (${name}). Will try again.`);
        })
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, this.options.intervalMs ?? 1000);
        });
    };
    tick();
  }

  /** Waits for the batch in progress. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}

// Module 22 (task 220): makes a repeated delivery harmless.
import type { EventEnvelope, EventName } from '@dm/contracts';
import type pg from 'pg';
import { inTransaction, type Transaction } from './database.js';
import { parseEvent } from './events.js';

export interface EventConsumer {
  /** Stored in consumed_events. Never rename it, or old events count as new. */
  name: string;
  types: readonly EventName[];
  /** Write database changes through `tx`, so they are saved together with the "done" mark. */
  handle(event: EventEnvelope, tx: Transaction): Promise<void>;
}

/**
 * Runs `work` only if this consumer has not finished this event before. Returns false for a repeat.
 * If `work` fails, nothing is saved and the event can be tried again.
 *
 * Database changes made through `tx` happen exactly once. A call to an outside service (SMS,
 * M-Pesa) cannot be rolled back, so such a call also needs its own repeat protection.
 */
export function consumeOnce(
  pool: pg.Pool,
  consumer: string,
  eventId: string,
  work: (tx: Transaction) => Promise<void>,
): Promise<boolean> {
  return inTransaction(pool, async (tx) => {
    // A second copy arriving at the same moment waits here until the first one finishes.
    const claim = await tx.query(
      `INSERT INTO consumed_events (consumer, event_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING event_id`,
      [consumer, eventId],
    );
    if (claim.rows.length === 0) return false;
    await work(tx);
    return true;
  });
}

/** Gives one delivered event to every consumer of its type. One failure does not block the rest. */
export async function deliverEvent(
  pool: pg.Pool,
  consumers: readonly EventConsumer[],
  delivered: unknown,
): Promise<void> {
  const event = parseEvent(delivered);
  const failures: unknown[] = [];
  for (const consumer of consumers) {
    if (!consumer.types.includes(event.type)) continue;
    try {
      await consumeOnce(pool, consumer.name, event.id, (tx) => consumer.handle(event, tx));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) {
    throw new AggregateError(failures, `${failures.length} consumer(s) failed`);
  }
}

export function assertUniqueNames(consumers: readonly EventConsumer[]): void {
  if (new Set(consumers.map((c) => c.name)).size !== consumers.length) {
    throw new Error('Two event consumers have the same name');
  }
}

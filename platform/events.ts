// Module 22 (task 220): checking events and writing them to the outbox.
import { DomainError, EVENT_CATALOGUE, type EventEnvelope } from '@dm/contracts';
import { currentRequestId } from './context.js';
import type { Transaction } from './database.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME_WITH_OFFSET = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Returns the event, or throws VALIDATION_FAILED naming the wrong fields (never their values). */
export function parseEvent(value: unknown): EventEnvelope {
  const event = (isObject(value) ? value : {}) as Partial<Record<keyof EventEnvelope, unknown>>;
  const checks: [string, boolean][] = [
    ['id', typeof event.id === 'string' && UUID.test(event.id)],
    ['type', typeof event.type === 'string' && Object.hasOwn(EVENT_CATALOGUE, event.type)],
    ['version', Number.isInteger(event.version) && (event.version as number) > 0],
    [
      'occurredAt',
      typeof event.occurredAt === 'string' &&
        TIME_WITH_OFFSET.test(event.occurredAt) &&
        !Number.isNaN(Date.parse(event.occurredAt)),
    ],
    ['correlationId', event.correlationId === undefined || typeof event.correlationId === 'string'],
    ['payload', isObject(event.payload)],
  ];
  const fields = checks.filter(([, ok]) => !ok).map(([name]) => name);
  if (fields.length) {
    throw new DomainError('VALIDATION_FAILED', 'The event is not valid', { fields });
  }
  return value as EventEnvelope;
}

/**
 * Saves an event in the caller's transaction, so it exists exactly when the change is saved.
 * Returns false if an event with this id is already there.
 */
export async function publishEvent(tx: Transaction, event: EventEnvelope): Promise<boolean> {
  const e = parseEvent(event);
  const result = await tx.query(
    `INSERT INTO outbox_events (id, type, version, occurred_at, correlation_id, payload)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [
      e.id,
      e.type,
      e.version,
      e.occurredAt,
      e.correlationId ?? currentRequestId() ?? null,
      JSON.stringify(e.payload),
    ],
  );
  return result.rows.length === 1;
}

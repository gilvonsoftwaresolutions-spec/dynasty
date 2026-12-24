// The only two statements that write the logs.
import { currentRequestId, type Transaction } from '@dm/platform';
import type { ActivityEntry, AuditEntry } from '../domain/entries.js';
import { withoutSecrets } from '../domain/redaction.js';

const json = (values: object | null | undefined) =>
  values ? JSON.stringify(withoutSecrets(values)) : null;

/**
 * Adds to the audit log in the caller's transaction, so the entry exists exactly when the change
 * is saved. Returns false if this `sourceId` is already recorded.
 */
export async function recordAudit(tx: Transaction, entry: AuditEntry): Promise<boolean> {
  const { rows } = await tx.query(
    `INSERT INTO audit_log (occurred_at, actor_id, action, entity_type, entity_id, before, after,
                            correlation_id, source_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (source_id) DO NOTHING RETURNING id`,
    [
      entry.occurredAt ?? new Date(),
      entry.actorId,
      entry.action,
      entry.entityType,
      entry.entityId,
      json(entry.before),
      json(entry.after),
      entry.correlationId ?? currentRequestId() ?? null,
      entry.sourceId ?? null,
    ],
  );
  return rows.length === 1;
}

/** Adds to a user's activity history, in the same way. */
export async function recordActivity(tx: Transaction, entry: ActivityEntry): Promise<boolean> {
  const { rows } = await tx.query(
    `INSERT INTO activity_log (occurred_at, user_id, action, entity_type, entity_id, details,
                               source_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (source_id, user_id) DO NOTHING RETURNING id`,
    [
      entry.occurredAt ?? new Date(),
      entry.userId,
      entry.action,
      entry.entityType,
      entry.entityId,
      json(entry.details),
      entry.sourceId ?? null,
    ],
  );
  return rows.length === 1;
}

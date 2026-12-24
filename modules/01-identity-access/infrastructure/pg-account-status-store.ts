import { randomUUID } from 'node:crypto';
import { createEnvelope, type EventName } from '@dm/contracts';
import { recordAudit } from '@dm/m21-reporting-audit';
import { inTransaction, publishEvent, type Transaction } from '@dm/platform';
import type { AccountStatusStore, StatusChange } from '../application/account-status.js';
import { statusAfter, type AccountStatus, type StatusAction } from '../domain/account-status.js';
import { revokeSessions } from './pg-session-revocation.js';

type Pool = Parameters<typeof inTransaction>[0];

/** The name in the audit log, and the event to send where the guide names one. */
const RECORDS: Record<StatusAction, { action: string; event?: EventName }> = {
  suspend: { action: 'user.suspended', event: 'user.suspended' },
  reactivate: { action: 'user.reactivated', event: 'user.reactivated' },
  deactivate: { action: 'user.deactivated' },
  delete: { action: 'user.deleted' },
};

async function changeStatus(
  tx: Transaction,
  what: StatusAction,
  { userId, actorId, reason }: StatusChange,
): Promise<AccountStatus | undefined> {
  // The same lock as sign-in and renewal, so no session can be started while the status changes.
  const { rows } = await tx.query('SELECT status FROM users WHERE id = $1 FOR NO KEY UPDATE', [
    userId,
  ]);
  if (!rows[0]) return undefined;
  const before = rows[0]['status'] as AccountStatus;
  const after = statusAfter(what, before);
  if (after === before) return after;

  await tx.query(
    `UPDATE users SET status = $2::text, updated_at = now(),
            deleted_at = CASE WHEN $2::text = 'deleted' THEN now() END
      WHERE id = $1`,
    [userId, after],
  );
  // Also on reactivation, so that no old sign-in can ever come back.
  await revokeSessions(tx, userId, 'all');

  const { action, event } = RECORDS[what];
  const id = randomUUID();
  const occurredAt = new Date().toISOString();
  if (event) {
    // Ids only: events are kept and copied to the queue, and the reason is free text.
    const payload = { userId, changedBy: actorId };
    await publishEvent(tx, createEnvelope({ id, type: event, occurredAt, payload }));
  }
  await recordAudit(tx, {
    actorId,
    action,
    entityType: 'user',
    entityId: userId,
    before: { status: before },
    after: { status: after, ...(reason !== undefined && { reason }) },
    occurredAt,
    sourceId: id,
  });
  return after;
}

/**
 * The soft delete, for task 15 (account deletion): marks the account as deleted and ends its
 * sessions, in the caller's transaction. Personal data is not removed here. Answers 'deleted'
 * (also when it already was), or undefined if there is no such account.
 */
export function markAccountDeleted(
  tx: Transaction,
  change: StatusChange,
): Promise<AccountStatus | undefined> {
  return changeStatus(tx, 'delete', change);
}

export class PgAccountStatusStore implements AccountStatusStore {
  constructor(private readonly pool: Pool) {}

  suspend(change: StatusChange & { reason: string }) {
    return inTransaction(this.pool, (tx) => changeStatus(tx, 'suspend', change));
  }

  reactivate(change: StatusChange & { reason: string }) {
    return inTransaction(this.pool, (tx) => changeStatus(tx, 'reactivate', change));
  }

  deactivate(userId: string) {
    return inTransaction(this.pool, (tx) =>
      changeStatus(tx, 'deactivate', { userId, actorId: userId }),
    );
  }
}

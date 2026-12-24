import { randomUUID } from 'node:crypto';
import { createEnvelope, type RequestStatus, type ServiceType } from '@dm/contracts';
import { inTransaction, publishEvent, type Transaction } from '@dm/platform';
import type { StatusStore, VersionedRequest } from '../application/status.js';
import { STATUS_EVENT } from '../domain/status-machine.js';
import { COLUMNS, toRequest } from './pg-request-store.js';

type Pool = Parameters<typeof inTransaction>[0];

/** One sweep takes at most this many of each service; the next one takes the rest. */
const BATCH = 100;

const toVersioned = (row: Record<string, unknown>): VersionedRequest => ({
  ...toRequest(row),
  version: row['version'] as number,
});

/**
 * The only code that writes service_requests.status. Each change adds its row to
 * service_request_status_history in the same transaction (a trigger, migration 0016).
 */
export class PgStatusStore implements StatusStore {
  constructor(private readonly pool: Pool) {}

  async find(requestId: string, tx?: Transaction): Promise<VersionedRequest | undefined> {
    const { rows } = await (tx ?? this.pool).query(
      `SELECT ${COLUMNS}, version FROM service_requests WHERE id = $1`,
      [requestId],
    );
    return rows[0] && toVersioned(rows[0]);
  }

  move(
    current: VersionedRequest,
    to: RequestStatus,
    changedBy: string | null,
    tx?: Transaction,
    alsoWrite?: (tx: Transaction, moved: VersionedRequest) => Promise<void>,
  ): Promise<VersionedRequest | undefined> {
    const save = async (db: Transaction) => {
      // Tells the history trigger who is changing it, until the transaction ends. Set every time,
      // so that a system change does not take the name of an earlier one in the same transaction.
      await db.query(`SELECT set_config('dm.status_changed_by', $1, true)`, [changedBy ?? '']);
      // The version check: of two changes made from the same reading, one matches no row.
      const { rows } = await db.query(
        `UPDATE service_requests SET status = $3, version = version + 1, updated_at = now()
          WHERE id = $1 AND version = $2 RETURNING ${COLUMNS}, version`,
        [current.id, current.version, to],
      );
      if (!rows[0]) return undefined;
      const moved = toVersioned(rows[0]);
      const payload = {
        requestId: moved.id,
        customerId: moved.customerId,
        serviceType: moved.serviceType,
        amount: moved.amount,
        from: current.status,
        to,
        version: moved.version,
        changedBy,
      };
      const own = STATUS_EVENT[to];
      for (const type of [...(own ? [own] : []), 'request.status_changed' as const]) {
        await publishEvent(
          db,
          createEnvelope({
            id: randomUUID(),
            type,
            occurredAt: new Date().toISOString(),
            payload,
          }),
        );
      }
      await alsoWrite?.(db, moved);
      return moved;
    };
    return tx ? save(tx) : inTransaction(this.pool, save);
  }

  async findUnpaid(serviceType: ServiceType, olderThanMinutes: number) {
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS}, version FROM service_requests
        WHERE status = 'pending_payment' AND service_type = $1
          AND created_at <= now() - make_interval(mins => $2)
        ORDER BY created_at LIMIT ${BATCH}`,
      [serviceType, olderThanMinutes],
    );
    return rows.map(toVersioned);
  }
}

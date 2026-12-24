// One user's activity history, for the module that shows it (task 13).
import { createPool, type PageParams } from '@dm/platform';
import type { ActivityRecord } from '../domain/entries.js';

export function createActivityReader(databaseUrl: string) {
  const pool = createPool(databaseUrl);
  return {
    /** Newest first. The caller must pass the signed-in user's own id. */
    async list(userId: string, { pageSize, offset }: PageParams) {
      const [page, count] = await Promise.all([
        pool.query(
          `SELECT id, occurred_at, action, entity_type, entity_id, details FROM activity_log
            WHERE user_id = $1 ORDER BY occurred_at DESC, seq DESC LIMIT $2 OFFSET $3`,
          [userId, pageSize, offset],
        ),
        pool.query('SELECT count(*) AS total FROM activity_log WHERE user_id = $1', [userId]),
      ]);
      return {
        entries: page.rows.map((row): ActivityRecord => ({
          id: row.id,
          occurredAt: (row.occurred_at as Date).toISOString(),
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          details: row.details,
        })),
        total: Number(count.rows[0]!.total),
      };
    },
    close: () => pool.end(),
  };
}

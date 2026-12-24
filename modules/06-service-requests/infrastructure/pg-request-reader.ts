import type { RequestStatus } from '@dm/contracts';
import type { inTransaction } from '@dm/platform';
import type { RequestReader, RequestScope } from '../application/views.js';
import { COLUMNS, toRequest } from './pg-request-store.js';

type Pool = Parameters<typeof inTransaction>[0];

interface HistoryRow {
  from: RequestStatus | null;
  to: RequestStatus;
  at: string;
  changedBy: string | null;
}

export class PgRequestReader implements RequestReader {
  constructor(private readonly pool: Pool) {}

  async list(scope: RequestScope, limit: number, offset: number) {
    // A null customer matches no row.
    const where = scope === 'all' ? '' : 'WHERE customer_id = $1 OR id = ANY($2::uuid[])';
    const values: unknown[] = scope === 'all' ? [] : [scope.customerId, scope.requestIds];
    const [page, count] = await Promise.all([
      this.pool.query(
        `SELECT ${COLUMNS} FROM service_requests ${where}
          ORDER BY created_at DESC, id DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset],
      ),
      this.pool.query(`SELECT count(*)::int AS total FROM service_requests ${where}`, values),
    ]);
    return { requests: page.rows.map(toRequest), total: count.rows[0]!['total'] as number };
  }

  async find(requestId: string) {
    // One statement, so the status and the history cannot disagree.
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS},
         (SELECT coalesce(json_agg(json_build_object(
                    'from', h.from_status, 'to', h.to_status,
                    'at', h.changed_at, 'changedBy', h.changed_by) ORDER BY h.version), '[]')
            FROM service_request_status_history h
           WHERE h.request_id = service_requests.id) AS history
         FROM service_requests WHERE id = $1`,
      [requestId],
    );
    if (!rows[0]) return undefined;
    return {
      request: toRequest(rows[0]),
      history: (rows[0]['history'] as HistoryRow[]).map((entry) => ({
        ...entry,
        at: new Date(entry.at).toISOString(),
      })),
    };
  }
}

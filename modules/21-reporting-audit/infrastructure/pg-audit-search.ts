import type { PageParams, SqlExecutor } from '@dm/platform';
import type { AuditFilter, AuditSearch } from '../application/audit-search.js';
import type { AuditRecord } from '../domain/entries.js';

/** The column and comparison of each filter. Only these ever become part of a statement. */
const CONDITIONS: Record<keyof AuditFilter, string> = {
  actorId: 'actor_id =',
  action: 'action =',
  entityType: 'entity_type =',
  entityId: 'entity_id =',
  from: 'occurred_at >=',
  to: 'occurred_at <=',
};

const toRecord = (row: Record<string, unknown>): AuditRecord => ({
  id: row['id'] as string,
  occurredAt: (row['occurred_at'] as Date).toISOString(),
  actorId: row['actor_id'] as string | null,
  action: row['action'] as string,
  entityType: row['entity_type'] as string,
  entityId: row['entity_id'] as string,
  before: row['before'] as AuditRecord['before'],
  after: row['after'] as AuditRecord['after'],
  correlationId: row['correlation_id'] as string | null,
});

export class PgAuditSearch implements AuditSearch {
  constructor(private readonly db: SqlExecutor) {}

  async search(filter: AuditFilter, { pageSize, offset }: PageParams) {
    const values: unknown[] = [];
    const conditions: string[] = [];
    for (const [name, condition] of Object.entries(CONDITIONS)) {
      const value = filter[name as keyof AuditFilter];
      if (value !== undefined) conditions.push(`${condition} $${values.push(value)}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [page, count] = await Promise.all([
      this.db.query(
        `SELECT id, occurred_at, actor_id, action, entity_type, entity_id, before, after,
                correlation_id
           FROM audit_log ${where}
          ORDER BY occurred_at DESC, seq DESC
          LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, offset],
      ),
      this.db.query(`SELECT count(*) AS total FROM audit_log ${where}`, values),
    ]);
    return { entries: page.rows.map(toRecord), total: Number(count.rows[0]!['total']) };
  }
}

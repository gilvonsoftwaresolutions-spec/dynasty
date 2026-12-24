import type { SqlExecutor } from '@dm/platform';
import type { StoredTemplate, TemplateFilter, TemplateStore } from '../application/templates.js';
import type { TemplateInput } from '../domain/template.js';

const COLUMNS = 'event_name, audience, channel, subject, body, version, updated_at';

function toTemplate(row: Record<string, unknown>): StoredTemplate {
  return {
    event: row['event_name'] as StoredTemplate['event'],
    audience: row['audience'] as StoredTemplate['audience'],
    channel: row['channel'] as StoredTemplate['channel'],
    subject: row['subject'] as string | null,
    body: row['body'] as string,
    version: row['version'] as number,
    updatedAt: (row['updated_at'] as Date).toISOString(),
  };
}

export class PgTemplateStore implements TemplateStore {
  constructor(private readonly db: SqlExecutor) {}

  async list(filter: TemplateFilter, page: { pageSize: number; offset: number }) {
    const where = `WHERE ($1::text IS NULL OR event_name = $1)
      AND ($2::text IS NULL OR audience = $2) AND ($3::text IS NULL OR channel = $3)`;
    const values = [filter.event ?? null, filter.audience ?? null, filter.channel ?? null];
    const count = await this.db.query(
      `SELECT count(*)::int AS total FROM notification_templates ${where}`,
      values,
    );
    const { rows } = await this.db.query(
      `SELECT ${COLUMNS} FROM notification_templates ${where}
       ORDER BY event_name, audience, channel LIMIT $4 OFFSET $5`,
      [...values, page.pageSize, page.offset],
    );
    return { rows: rows.map(toTemplate), total: count.rows[0]!['total'] as number };
  }

  async save(template: TemplateInput, updatedBy: string): Promise<StoredTemplate> {
    const key = [template.event, template.audience, template.channel];
    // One statement, so two saves at once still leave one row.
    const written = await this.db.query(
      `INSERT INTO notification_templates AS t
         (event_name, audience, channel, subject, body, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (event_name, audience, channel) DO UPDATE
         SET subject = EXCLUDED.subject, body = EXCLUDED.body, updated_by = EXCLUDED.updated_by,
             version = t.version + 1, updated_at = now()
         WHERE (t.subject, t.body) IS DISTINCT FROM (EXCLUDED.subject, EXCLUDED.body)
       RETURNING ${COLUMNS}`,
      [...key, template.subject, template.body, updatedBy],
    );
    if (written.rows[0]) return toTemplate(written.rows[0]);
    const unchanged = await this.db.query(
      `SELECT ${COLUMNS} FROM notification_templates
       WHERE event_name = $1 AND audience = $2 AND channel = $3`,
      key,
    );
    return toTemplate(unchanged.rows[0]!);
  }
}

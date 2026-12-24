import { inTransaction, type PageParams } from '@dm/platform';
import type { AccountSessionStore, ActiveSession } from '../application/devices.js';
import type { SessionRef } from '../application/sessions.js';
import { revokeSessions } from './pg-session-revocation.js';

type Pool = Parameters<typeof inTransaction>[0];
type Transaction = Parameters<Parameters<typeof inTransaction>[1]>[0];

const LIVE = `FROM refresh_tokens WHERE user_id = $1 GROUP BY family_id
  HAVING bool_or(revoked_at IS NULL AND expires_at > now())`;

/** The same lock as sign-in and renewal, so a session cannot be renewed while it is ended. */
const lockAccount = (tx: Transaction, userId: string) =>
  tx.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);

export class PgAccountSessionStore implements AccountSessionStore {
  constructor(private readonly pool: Pool) {}

  async list(userId: string, { pageSize, offset }: PageParams) {
    const [page, count] = await Promise.all([
      this.pool.query(
        `SELECT family_id, min(created_at) AS signed_in_at, max(created_at) AS renewed_at,
                max(expires_at) FILTER (WHERE revoked_at IS NULL) AS expires_at
           ${LIVE} ORDER BY renewed_at DESC, family_id LIMIT $2 OFFSET $3`,
        [userId, pageSize, offset],
      ),
      this.pool.query(`SELECT count(*)::int AS total FROM (SELECT 1 ${LIVE}) live`, [userId]),
    ]);
    const sessions: ActiveSession[] = page.rows.map((row) => ({
      id: row['family_id'] as string,
      signedInAt: row['signed_in_at'] as Date,
      lastRenewedAt: row['renewed_at'] as Date,
      expiresAt: row['expires_at'] as Date,
    }));
    return { sessions, total: count.rows[0]!['total'] as number };
  }

  end({ userId, sessionId }: SessionRef): Promise<number | undefined> {
    return inTransaction(this.pool, async (tx) => {
      await lockAccount(tx, userId);
      const { rows } = await tx.query(
        'SELECT 1 FROM refresh_tokens WHERE family_id = $2 AND user_id = $1 LIMIT 1',
        [userId, sessionId],
      );
      return rows.length ? revokeSessions(tx, userId, { only: sessionId }) : undefined;
    });
  }

  endOthers({ userId, sessionId }: SessionRef): Promise<number> {
    return inTransaction(this.pool, async (tx) => {
      await lockAccount(tx, userId);
      return revokeSessions(tx, userId, { except: sessionId });
    });
  }
}

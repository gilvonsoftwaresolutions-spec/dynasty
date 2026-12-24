import type { Role } from '@dm/contracts';
import { inTransaction } from '@dm/platform';
import type {
  ActiveSession,
  NewRefreshToken,
  Rotation,
  SessionRef,
  SessionStore,
} from '../application/sessions.js';
import { revokeSessions } from './pg-session-revocation.js';

type Pool = Parameters<typeof inTransaction>[0];
type Transaction = Parameters<Parameters<typeof inTransaction>[1]>[0];

/**
 * Every write to a session locks the account first, as a password reset or change does. So they
 * happen one after another, and each one sees what the others saved.
 */
async function lockAccount(tx: Transaction, userId: string) {
  const { rows } = await tx.query(
    'SELECT status, password_hash FROM users WHERE id = $1 FOR NO KEY UPDATE',
    [userId],
  );
  return rows[0];
}

const insertToken = (tx: Transaction, token: SessionRef & NewRefreshToken) =>
  tx.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4))`,
    [token.userId, token.sessionId, token.tokenHash, token.lifetimeSeconds],
  );

export class PgSessionStore implements SessionStore {
  constructor(private readonly pool: Pool) {}

  open(session: SessionRef & NewRefreshToken, passwordHash: string): Promise<boolean> {
    return inTransaction(this.pool, async (tx) => {
      const account = await lockAccount(tx, session.userId);
      if (account?.['status'] !== 'active' || account['password_hash'] !== passwordHash) {
        return false;
      }
      await insertToken(tx, session);
      return true;
    });
  }

  rotate(oldHash: string, next: NewRefreshToken): Promise<Rotation> {
    return inTransaction(this.pool, async (tx): Promise<Rotation> => {
      const { rows: owners } = await tx.query(
        'SELECT user_id FROM refresh_tokens WHERE token_hash = $1',
        [oldHash],
      );
      if (!owners[0]) return { outcome: 'refused' };
      const userId = owners[0]['user_id'] as string;
      const account = await lockAccount(tx, userId);

      // Read only now: another request may have used the token while this one waited.
      const { rows } = await tx.query(
        `SELECT id, family_id, revoked_at IS NOT NULL AS revoked, expires_at <= now() AS expired
           FROM refresh_tokens WHERE token_hash = $1`,
        [oldHash],
      );
      const token = rows[0]!;
      const session = { userId, sessionId: token['family_id'] as string };
      if (token['revoked']) {
        // Returned, not thrown, so that the revocation is saved.
        await revokeSessions(tx, userId, { only: session.sessionId });
        return { outcome: 'reused', ...session };
      }
      if (token['expired'] || account?.['status'] !== 'active') return { outcome: 'refused' };

      await tx.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [token['id']]);
      await insertToken(tx, { ...session, ...next });
      return { outcome: 'rotated', ...session };
    });
  }

  revoke(session: SessionRef): Promise<void> {
    return inTransaction(this.pool, async (tx) => {
      await lockAccount(tx, session.userId);
      await revokeSessions(tx, session.userId, { only: session.sessionId });
    });
  }

  async findActive({ userId, sessionId }: SessionRef): Promise<ActiveSession | undefined> {
    const { rows } = await this.pool.query(
      `SELECT ARRAY(SELECT r.role_code FROM user_roles r
                     WHERE r.user_id = u.id AND r.revoked_at IS NULL) AS roles,
              CASE WHEN $2 = ANY(m.verified_sessions) THEN 'given'
                   WHEN m.confirmed_at IS NOT NULL THEN 'not_given'
                   ELSE 'not_set_up' END AS second_factor
         FROM users u LEFT JOIN user_mfa m ON m.user_id = u.id
        WHERE u.id = $1 AND u.status = 'active' AND EXISTS (
          SELECT 1 FROM refresh_tokens t
           WHERE t.family_id = $2 AND t.user_id = u.id
             AND t.revoked_at IS NULL AND t.expires_at > now())`,
      [userId, sessionId],
    );
    const row = rows[0];
    return (
      row && {
        roles: row['roles'] as Role[],
        secondFactor: row['second_factor'] as ActiveSession['secondFactor'],
      }
    );
  }
}

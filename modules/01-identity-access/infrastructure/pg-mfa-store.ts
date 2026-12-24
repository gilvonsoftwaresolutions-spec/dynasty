import { DomainError } from '@dm/contracts';
import { inTransaction } from '@dm/platform';
import type { MfaRecord, MfaState, MfaStore } from '../application/mfa.service.js';

type Pool = Parameters<typeof inTransaction>[0];

const toRecord = (row: Record<string, unknown>): MfaRecord => ({
  secretEncrypted: row['secret_encrypted'] as string,
  recoveryCodeHashes: row['recovery_code_hashes'] as string[],
  confirmedAt: row['confirmed_at'] as Date | null,
  pendingSessionId: row['pending_session_id'] as string | null,
  // bigint arrives as text. A time step is far below the largest safe number.
  lastUsedStep: row['last_used_step'] === null ? null : Number(row['last_used_step']),
  verifiedSessions: row['verified_sessions'] as string[],
  failedAttempts: row['failed_attempts'] as number,
  lockedUntil: row['locked_until'] as Date | null,
});

export class PgMfaStore implements MfaStore {
  constructor(private readonly pool: Pool) {}

  update<T>(
    userId: string,
    decide: (state: MfaState) => { save?: MfaRecord; result: T },
  ): Promise<T> {
    return inTransaction(this.pool, async (tx) => {
      // The account is locked, as for every write to a session. This also covers a first row.
      const { rows: users } = await tx.query(
        `SELECT coalesce(email, phone) AS name FROM users
          WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE`,
        [userId],
      );
      if (!users[0]) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
      const { rows } = await tx.query('SELECT * FROM user_mfa WHERE user_id = $1', [userId]);
      const { rows: sessions } = await tx.query(
        `SELECT DISTINCT family_id FROM refresh_tokens
          WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()`,
        [userId],
      );
      const { save, result } = decide({
        accountName: users[0]['name'] as string,
        liveSessions: sessions.map((row) => row['family_id'] as string),
        record: rows[0] && toRecord(rows[0]),
      });
      if (save) {
        await tx.query(
          `INSERT INTO user_mfa (user_id, secret_encrypted, recovery_code_hashes, confirmed_at,
             pending_session_id, last_used_step, verified_sessions, failed_attempts, locked_until)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (user_id) DO UPDATE SET
             secret_encrypted = EXCLUDED.secret_encrypted, -- secret-scan: allow (a column name)
             recovery_code_hashes = EXCLUDED.recovery_code_hashes,
             confirmed_at = EXCLUDED.confirmed_at,
             pending_session_id = EXCLUDED.pending_session_id,
             last_used_step = EXCLUDED.last_used_step,
             verified_sessions = EXCLUDED.verified_sessions,
             failed_attempts = EXCLUDED.failed_attempts,
             locked_until = EXCLUDED.locked_until,
             updated_at = now()`,
          [
            userId,
            save.secretEncrypted,
            save.recoveryCodeHashes,
            save.confirmedAt,
            save.pendingSessionId,
            save.lastUsedStep,
            save.verifiedSessions,
            save.failedAttempts,
            save.lockedUntil,
          ],
        );
      }
      return result;
    });
  }
}

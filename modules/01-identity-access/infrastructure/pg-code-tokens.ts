// The one-time code rows in verification_tokens: the same limits for every purpose.
import { inTransaction } from '@dm/platform';
import { VERIFICATION_RULES as RULES } from '../domain/verification.js';

type Pool = Parameters<typeof inTransaction>[0];

/** Fixed texts, safe to put into SQL. Nothing a caller sends is ever placed here. */
export interface CodeRule {
  purpose: 'email_verify' | 'phone_verify' | 'password_reset';
  column: 'email' | 'phone';
  /** Which accounts may use such a code, as a condition on `users`. */
  eligible: string;
}

export function issueCode(
  pool: Pool,
  { purpose, column, eligible }: CodeRule,
  to: string,
  codeHash: string,
): Promise<boolean> {
  return inTransaction(pool, async (tx) => {
    // The lock makes requests for one account take turns, so the limits cannot be passed.
    const { rows: users } = await tx.query(
      `SELECT id FROM users WHERE ${column} = $1 AND ${eligible} FOR UPDATE`,
      [to],
    );
    const userId = users[0]?.['id'];
    if (!userId) return false;

    const { rows } = await tx.query(
      `SELECT count(*)::int AS sent,
              coalesce(max(created_at) > now() - make_interval(secs => $3), false) AS too_soon
         FROM verification_tokens
        WHERE user_id = $1 AND purpose = $2 AND created_at > now() - interval '1 hour'`,
      [userId, purpose, RULES.resendWaitSeconds],
    );
    if (rows[0]!['too_soon'] || (rows[0]!['sent'] as number) >= RULES.maxPerHour) return false;

    await tx.query(
      `UPDATE verification_tokens SET closed_at = now()
        WHERE user_id = $1 AND purpose = $2 AND closed_at IS NULL`,
      [userId, purpose],
    );
    await tx.query(
      `INSERT INTO verification_tokens (user_id, purpose, sent_to, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
      [userId, purpose, to, codeHash, RULES.lifetimeMinutes],
    );
    return true;
  });
}

/** Counts one try against the open code that was sent to this email or phone. */
export async function takeCodeAttempt(
  pool: Pool,
  { purpose, column, eligible }: CodeRule,
  to: string,
): Promise<{ id: string; codeHash: string } | undefined> {
  // One statement, so many guesses at the same moment are still counted one by one.
  const { rows } = await pool.query(
    `UPDATE verification_tokens t SET attempts = t.attempts + 1
       FROM users u
      WHERE u.id = t.user_id AND u.${column} = $1 AND t.sent_to = $1 AND t.purpose = $2
        AND ${eligible} AND t.closed_at IS NULL AND t.expires_at > now() AND t.attempts < $3
      RETURNING t.id, t.token_hash`,
    [to, purpose, RULES.maxAttempts],
  );
  const row = rows[0];
  return row && { id: row['id'] as string, codeHash: row['token_hash'] as string };
}

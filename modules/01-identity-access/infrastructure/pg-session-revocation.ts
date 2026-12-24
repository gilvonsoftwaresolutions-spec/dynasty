import { randomUUID } from 'node:crypto';
import { createEnvelope } from '@dm/contracts';
import { publishEvent, type Transaction } from '@dm/platform';

/**
 * Revokes the tokens of the chosen sessions of one user, and sends session.revoked for each
 * session that was still live. The caller has locked the account. Returns how many were live.
 */
export async function revokeSessions(
  tx: Transaction,
  userId: string,
  which: { only: string } | { except: string } | 'all',
): Promise<number> {
  const [condition, values] =
    which === 'all'
      ? ['TRUE', [userId]]
      : 'only' in which
        ? ['family_id = $2', [userId, which.only]]
        : ['family_id <> $2', [userId, which.except]];
  const { rows } = await tx.query(
    `WITH revoked AS (
       UPDATE refresh_tokens SET revoked_at = now()
        WHERE user_id = $1 AND ${condition} AND revoked_at IS NULL
        RETURNING family_id, expires_at)
     SELECT DISTINCT family_id FROM revoked WHERE expires_at > now()`,
    values,
  );
  for (const row of rows) {
    await publishEvent(
      tx,
      createEnvelope({
        id: randomUUID(),
        type: 'session.revoked',
        occurredAt: new Date().toISOString(),
        // Ids only: events are kept and copied to the queue.
        payload: { userId, sessionId: row['family_id'] as string },
      }),
    );
  }
  return rows.length;
}

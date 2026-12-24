import { randomUUID } from 'node:crypto';
import { createEnvelope } from '@dm/contracts';
import { inTransaction, publishEvent } from '@dm/platform';
import type { PasswordChange, PasswordStore } from '../application/password.service.js';
import { issueCode, takeCodeAttempt, type CodeRule } from './pg-code-tokens.js';

type Pool = Parameters<typeof inTransaction>[0];
type Transaction = Parameters<Parameters<typeof inTransaction>[1]>[0];

/** A code asked for by email works only with that email, and the same for a phone. */
const ruleFor = (to: string): CodeRule => ({
  purpose: 'password_reset',
  column: to.includes('@') ? 'email' : 'phone',
  eligible: `status = 'active'`,
});

/** What follows every new password, in the same transaction as saving it. */
async function afterNewPassword(
  tx: Transaction,
  userId: string,
  keepSessionId: string | null,
): Promise<void> {
  await tx.query(
    `UPDATE verification_tokens SET closed_at = now()
      WHERE user_id = $1 AND purpose = 'password_reset' AND closed_at IS NULL`,
    [userId],
  );
  // IS DISTINCT FROM: with no session to keep, every row matches.
  await tx.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND family_id IS DISTINCT FROM $2::uuid`,
    [userId, keepSessionId],
  );
  await publishEvent(
    tx,
    createEnvelope({
      id: randomUUID(),
      type: 'user.password_changed',
      occurredAt: new Date().toISOString(),
      // No email or phone: events are kept and copied to the queue.
      payload: { userId },
    }),
  );
}

export class PgPasswordStore implements PasswordStore {
  constructor(private readonly pool: Pool) {}

  issue(to: string, codeHash: string): Promise<boolean> {
    return issueCode(this.pool, ruleFor(to), to, codeHash);
  }

  takeAttempt(to: string) {
    return takeCodeAttempt(this.pool, ruleFor(to), to);
  }

  async findActiveHash(userId: string): Promise<string | undefined> {
    const { rows } = await this.pool.query(
      `SELECT password_hash FROM users WHERE id = $1 AND status = 'active'`,
      [userId],
    );
    return rows[0]?.['password_hash'] as string | undefined;
  }

  reset(tokenId: string, newHash: string): Promise<boolean> {
    return inTransaction(this.pool, async (tx) => {
      // The account is locked first, in the same order as `issueCode`, so they cannot deadlock.
      await tx.query(
        `SELECT u.id FROM users u JOIN verification_tokens t ON t.user_id = u.id
          WHERE t.id = $1 FOR UPDATE OF u`,
        [tokenId],
      );
      const { rows: used } = await tx.query(
        `UPDATE verification_tokens SET closed_at = now()
          WHERE id = $1 AND purpose = 'password_reset' AND closed_at IS NULL
          RETURNING user_id, sent_to`,
        [tokenId],
      );
      if (!used[0]) return false;
      const { rows } = await tx.query(
        `UPDATE users SET password_hash = $2, updated_at = now()
          WHERE id = $1 AND status = 'active' AND (email = $3 OR phone = $3) RETURNING id`,
        [used[0]['user_id'], newHash, used[0]['sent_to']],
      );
      if (!rows[0]) return false;
      await afterNewPassword(tx, rows[0]['id'] as string, null);
      return true;
    });
  }

  change({ userId, oldHash, newHash, keepSessionId }: PasswordChange): Promise<boolean> {
    return inTransaction(this.pool, async (tx) => {
      // Matching the old hash lets only one of two changes made at the same moment succeed.
      const { rows } = await tx.query(
        `UPDATE users SET password_hash = $3, updated_at = now()
          WHERE id = $1 AND password_hash = $2 AND status = 'active' RETURNING id`,
        [userId, oldHash, newHash],
      );
      if (!rows[0]) return false;
      await afterNewPassword(tx, userId, keepSessionId);
      return true;
    });
  }
}

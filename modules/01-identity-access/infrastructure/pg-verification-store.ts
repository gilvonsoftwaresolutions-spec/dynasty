import { randomUUID } from 'node:crypto';
import { createEnvelope } from '@dm/contracts';
import { inTransaction, publishEvent } from '@dm/platform';
import type { VerificationStore } from '../application/code-verification.js';
import { issueCode, takeCodeAttempt, type CodeRule } from './pg-code-tokens.js';

type Pool = Parameters<typeof inTransaction>[0];

/** Fixed names, safe to put into SQL. Nothing a caller sends is ever placed here. */
const CHANNELS = {
  email: {
    purpose: 'email_verify',
    column: 'email',
    verifiedAt: 'email_verified_at',
    event: 'user.email_verified',
  },
  phone: {
    purpose: 'phone_verify',
    column: 'phone',
    verifiedAt: 'phone_verified_at',
    event: 'user.phone_verified',
  },
} as const;

export class PgVerificationStore implements VerificationStore {
  private readonly channel: (typeof CHANNELS)[keyof typeof CHANNELS];
  /** An account that may still confirm this email or phone. */
  private readonly waiting: string;
  private readonly rule: CodeRule;

  constructor(
    private readonly pool: Pool,
    channel: keyof typeof CHANNELS,
  ) {
    this.channel = CHANNELS[channel];
    this.waiting = `status = 'active' AND ${this.channel.verifiedAt} IS NULL`;
    const { purpose, column } = this.channel;
    this.rule = { purpose, column, eligible: this.waiting };
  }

  issue(to: string, codeHash: string): Promise<boolean> {
    return issueCode(this.pool, this.rule, to, codeHash);
  }

  takeAttempt(to: string) {
    return takeCodeAttempt(this.pool, this.rule, to);
  }

  confirm(tokenId: string): Promise<boolean> {
    return inTransaction(this.pool, async (tx) => {
      // The account is locked first, in the same order as `issue`, so the two cannot deadlock.
      await tx.query(
        `SELECT u.id FROM users u JOIN verification_tokens t ON t.user_id = u.id
          WHERE t.id = $1 FOR UPDATE OF u`,
        [tokenId],
      );
      const { rows: used } = await tx.query(
        `UPDATE verification_tokens SET closed_at = now()
          WHERE id = $1 AND purpose = $2 AND closed_at IS NULL RETURNING user_id, sent_to`,
        [tokenId, this.channel.purpose],
      );
      if (!used[0]) return false;
      const { rows } = await tx.query(
        `UPDATE users SET ${this.channel.verifiedAt} = now(), updated_at = now()
          WHERE id = $1 AND ${this.channel.column} = $2 AND ${this.waiting} RETURNING id`,
        [used[0]['user_id'], used[0]['sent_to']],
      );
      if (!rows[0]) return false;
      await publishEvent(
        tx,
        createEnvelope({
          id: randomUUID(),
          type: this.channel.event,
          occurredAt: new Date().toISOString(),
          // No email or phone: events are kept and copied to the queue.
          payload: { userId: rows[0]['id'] },
        }),
      );
      return true;
    });
  }
}

import { inTransaction } from '@dm/platform';
import type { DeviceDirectory, DeviceStore } from '../application/devices.js';
import type { SessionRef } from '../application/sessions.js';

type Pool = Parameters<typeof inTransaction>[0];

export class PgDeviceStore implements DeviceStore, DeviceDirectory {
  constructor(private readonly pool: Pool) {}

  register({ userId, sessionId }: SessionRef, token: string): Promise<void> {
    return inTransaction(this.pool, async (tx) => {
      // Two registrations of one account happen one after the other.
      await tx.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
      // The phone gave this session a new token: the old one is finished.
      await tx.query('DELETE FROM device_tokens WHERE session_id = $1 AND token <> $2', [
        sessionId,
        token,
      ]);
      await tx.query(
        `INSERT INTO device_tokens (user_id, session_id, token) VALUES ($1, $2, $3)
         ON CONFLICT (md5(token)) DO UPDATE
           SET user_id = excluded.user_id, session_id = excluded.session_id, updated_at = now()
         WHERE (device_tokens.user_id, device_tokens.session_id)
               IS DISTINCT FROM (excluded.user_id, excluded.session_id)`,
        [userId, sessionId, token],
      );
    });
  }

  async tokensFor(userId: string): Promise<string[]> {
    const { rows } = await this.pool.query(
      `SELECT d.token FROM device_tokens d JOIN users u ON u.id = d.user_id
        WHERE d.user_id = $1 AND u.status = 'active' AND EXISTS (
          SELECT 1 FROM refresh_tokens t
           WHERE t.family_id = d.session_id AND t.user_id = d.user_id
             AND t.revoked_at IS NULL AND t.expires_at > now())
        ORDER BY d.created_at, d.id`,
      [userId],
    );
    return rows.map((row) => row['token'] as string);
  }

  async forget(tokens: readonly string[]): Promise<void> {
    await this.pool.query(
      `DELETE FROM device_tokens
        WHERE md5(token) IN (SELECT md5(t) FROM unnest($1::text[]) AS t)`,
      [tokens],
    );
  }
}

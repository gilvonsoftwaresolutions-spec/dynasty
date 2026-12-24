import type { PageParams } from '@dm/platform';
import type { SessionRef } from './sessions.js';

/** One sign-in that can still be renewed. */
export interface ActiveSession {
  id: string;
  signedInAt: Date;
  /** When its tokens were last renewed, or the sign-in if they never were. */
  lastRenewedAt: Date;
  /** When it ends if it is not renewed. */
  expiresAt: Date;
}

export interface AccountSessionStore {
  /** The live sessions of this user, the last used first. */
  list(userId: string, page: PageParams): Promise<{ sessions: ActiveSession[]; total: number }>;
  /**
   * Ends one session of this user. The number ended: 0 if it was over already. Undefined if the
   * user never had it, which includes the sessions of other people.
   */
  end(session: SessionRef): Promise<number | undefined>;
  /** Ends every live session of the user except this one. The number ended. */
  endOthers(current: SessionRef): Promise<number>;
}

export interface DeviceStore {
  /**
   * Gives this session this device token. A session has one token, and a token one session: it
   * moves from whoever had it before. Registering the same again changes nothing.
   */
  register(session: SessionRef, token: string): Promise<void>;
}

/**
 * The devices to push to, for Module 16. A device counts only while the session that registered
 * it is live and the account is active, so a logout or a revocation stops its messages at once.
 * Ask just before sending; do not keep the answer.
 */
export interface DeviceDirectory {
  tokensFor(userId: string): Promise<string[]>;
  /** For tokens that the push provider reported as `invalid token`. */
  forget(tokens: readonly string[]): Promise<void>;
}

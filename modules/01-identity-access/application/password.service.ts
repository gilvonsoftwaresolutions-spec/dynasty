import { DomainError } from '@dm/contracts';
import type { PasswordHasher } from './accounts.js';
import { OneTimeCodes, type CodeStore, type DeliverCode } from './code-verification.js';

export interface PasswordChange {
  userId: string;
  /** The hash that was checked. Nothing changes if it is no longer the stored one. */
  oldHash: string;
  newHash: string;
  /** The session that stays signed in. Null revokes every session. */
  keepSessionId: string | null;
}

/**
 * Both ways of saving a new password also revoke the sessions, close any open reset code and
 * save the user.password_changed event, all together or not at all.
 */
export interface PasswordStore extends CodeStore {
  /** Undefined unless the account exists and is active. */
  findActiveHash(userId: string): Promise<string | undefined>;
  /** Uses up the reset code and revokes every session. False if the code is no longer open. */
  reset(tokenId: string, newHash: string): Promise<boolean>;
  /** False if the password or the account changed in the meantime. */
  change(change: PasswordChange): Promise<boolean>;
}

/** Nest name for the service. */
export const PASSWORDS = Symbol('PASSWORDS');

export class PasswordService extends OneTimeCodes {
  constructor(
    private readonly store: PasswordStore,
    hasher: PasswordHasher,
    deliver: DeliverCode,
  ) {
    super(store, hasher, deliver);
  }

  /** `request` (inherited) sends the code. This spends it. */
  reset(to: string, code: string, newPassword: string): Promise<void> {
    return this.redeem(to, code, async (tokenId) =>
      // Hashed only now, for someone who has shown the right code.
      this.store.reset(tokenId, await this.hasher.hash(newPassword)),
    );
  }

  async change(
    caller: { userId: string; sessionId?: string },
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const oldHash = await this.store.findActiveHash(caller.userId);
    if (!oldHash) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    const changed =
      (await this.hasher.verify(currentPassword, oldHash)) &&
      (await this.store.change({
        userId: caller.userId,
        oldHash,
        newHash: await this.hasher.hash(newPassword),
        keepSessionId: caller.sessionId ?? null,
      }));
    if (!changed) {
      // Not NOT_SIGNED_IN: the apps would take that to mean the sign-in has ended.
      throw new DomainError('VALIDATION_FAILED', 'The current password is wrong', {
        fields: { currentPassword: 'is wrong' },
      });
    }
  }
}

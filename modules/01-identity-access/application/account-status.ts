import type { AccountStatus } from '../domain/account-status.js';

export interface StatusChange {
  userId: string;
  /** Who asked. For a user's own account it is the same as `userId`. */
  actorId: string;
  /** Why, in the staff member's words. It is kept in the audit log only. */
  reason?: string;
}

/**
 * Every change ends all sessions of the account and records the audit entry (and, where there is
 * one, the event) together with the new status, or none of it. Asking for the status the account
 * already has changes nothing. Each answers the status, or undefined if there is no such account,
 * and throws INVALID_STATE if the change is not possible.
 */
export interface AccountStatusStore {
  suspend(change: StatusChange & { reason: string }): Promise<AccountStatus | undefined>;
  reactivate(change: StatusChange & { reason: string }): Promise<AccountStatus | undefined>;
  deactivate(userId: string): Promise<AccountStatus | undefined>;
}

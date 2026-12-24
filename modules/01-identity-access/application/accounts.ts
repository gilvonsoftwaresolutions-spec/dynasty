import type { Role } from '@dm/contracts';
import type { Transaction } from '@dm/platform';

import type { AccountStatus } from '../domain/account-status.js';

export type { AccountStatus };

export type LoginOutcome =
  'success' | 'unknown_user' | 'wrong_password' | `account_${Exclude<AccountStatus, 'active'>}`;

/** What the API says about an account. It never includes the password hash. */
export interface Account {
  id: string;
  accountType: Role;
  email: string | null;
  phone: string | null;
}

export interface StoredAccount extends Account {
  passwordHash: string;
  status: AccountStatus;
}

export interface NewAccount {
  accountType: Role;
  email: string | null;
  phone: string | null;
  passwordHash: string;
}

/** Exactly one of the two. */
export type Identifier = { email: string } | { phone: string };

export interface LoginAttempt {
  userId: string | null;
  outcome: LoginOutcome;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AccountStore {
  /**
   * Saves the account and its user.registered event together, or neither.
   * Throws CONFLICT if the email or phone is already used. With `tx`, both are saved in that
   * transaction instead of a new one.
   */
  create(account: NewAccount, tx?: Transaction): Promise<Account>;
  find(identifier: Identifier): Promise<StoredAccount | undefined>;
  recordLogin(attempt: LoginAttempt): Promise<void>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** With no stored hash, does the same amount of work and answers false. */
  verify(password: string, storedHash: string | undefined): Promise<boolean>;
}

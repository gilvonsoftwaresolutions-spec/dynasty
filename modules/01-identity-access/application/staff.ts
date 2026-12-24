import { randomBytes } from 'node:crypto';
import { STAFF_ROLES } from '@dm/contracts';
import type { PageParams, Transaction } from '@dm/platform';
import type { AccountStatus, PasswordHasher } from './accounts.js';

export type StaffRole = (typeof STAFF_ROLES)[number];

export interface StaffMember {
  id: string;
  email: string | null;
  phone: string | null;
  status: AccountStatus;
  roles: StaffRole[];
}

export interface NewStaff {
  email: string | null;
  phone: string | null;
  /** At least one. The first also becomes the account type. */
  roles: readonly StaffRole[];
  passwordHash: string;
  /** Who invited. Null for the first admin. */
  invitedBy: string | null;
}

/** Every change saves its history and its role.changed event with it, or nothing. */
export interface StaffStore {
  list(page: PageParams): Promise<{ staff: StaffMember[]; total: number }>;
  /** Throws CONFLICT if the email or phone is already used. */
  create(staff: NewStaff, tx?: Transaction): Promise<StaffMember>;
  /**
   * Makes these the roles of a staff member. Asking for the roles they already have changes
   * nothing. Undefined if there is no staff member with this id.
   */
  setRoles(
    userId: string,
    roles: readonly StaffRole[],
    changedBy: string,
  ): Promise<StaffMember | undefined>;
}

/** Always in the same order, without repeats. */
export const inRoleOrder = (roles: readonly string[]): StaffRole[] =>
  STAFF_ROLES.filter((role) => roles.includes(role));

/**
 * A hash of a password that nobody knows. The invited person chooses their own with the code
 * that is sent to them.
 */
export const unusablePasswordHash = (hasher: PasswordHasher): Promise<string> =>
  hasher.hash(randomBytes(32).toString('base64url'));

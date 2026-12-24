import type { Role } from '@dm/contracts';
import type { PermissionCode } from '../domain/permissions.js';

/** What `GET /me` answers. */
export interface Profile {
  id: string;
  accountType: Role;
  email: string | null;
  phone: string | null;
  roles: readonly Role[];
  permissions: readonly string[];
}

export interface RoleDescription {
  code: Role;
  isStaff: boolean;
  permissions: readonly string[];
}

/** Reads roles and permissions. Nothing is cached, so a change counts from the next request. */
export interface AccessStore {
  /** True if the permission is open to every signed-in user, or one of the roles holds it. */
  isGranted(permission: PermissionCode, roles: readonly Role[]): Promise<boolean>;
  /** The account with what these roles may do. Undefined if there is no such account. */
  profile(userId: string, roles: readonly Role[]): Promise<Profile | undefined>;
  listRoles(): Promise<RoleDescription[]>;
}

/** Used when there is no database: nothing is allowed. */
export const NOTHING_GRANTED: AccessStore = {
  isGranted: async () => false,
  profile: async () => undefined,
  listRoles: async () => [],
};

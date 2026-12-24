/** The staff roles of the build guide. Other roles may not use this website. */
export const STAFF_ROLES = ['admin', 'ops', 'finance', 'support'] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

/** The staff roles among `roles`, always in the same order. */
export const staffRolesIn = (roles: readonly string[]): StaffRole[] =>
  STAFF_ROLES.filter((role) => roles.includes(role));

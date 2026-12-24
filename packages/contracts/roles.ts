// Roles used in the API address lists of the build guide, for example `[admin,ops]`.
export const ROLES = [
  'customer',
  'rider',
  'driver',
  'restaurant',
  'admin',
  'ops',
  'finance',
  'support',
] as const;

export type Role = (typeof ROLES)[number];

/** Staff roles. The guide makes two-factor sign-in mandatory for exactly these four. */
export const STAFF_ROLES = [
  'admin',
  'ops',
  'finance',
  'support',
] as const satisfies readonly Role[];

/** Words used in the guide's address lists that are not roles: "any signed-in user" and "no sign-in". */
export const ACCESS_MARKERS = ['any', 'public'] as const;

/**
 * Words the guide uses in address lists without defining them. They are kept as written so the
 * OpenAPI file matches the guide, and are open questions for the team:
 * `staff`, `provider` and `owner`.
 */
export const UNRESOLVED_ACCESS_WORDS = ['staff', 'provider', 'owner'] as const;

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

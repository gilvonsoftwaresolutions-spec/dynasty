// ASSUMED: openapi.json does not define these bodies yet ("The response shape is not defined
// yet"). Tasks 1, 5 and 6 must match them, or this is the only file to change. They are the same
// as in apps/customer_app/lib/core/session/auth_shapes.dart.

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

/** Reads `{"accessToken": "...", "refreshToken": "..."}`. Null when it is something else. */
export function tokensFrom(json: unknown): SessionTokens | null {
  const { accessToken, refreshToken } = (json ?? {}) as Record<string, unknown>;
  return isText(accessToken) && isText(refreshToken) ? { accessToken, refreshToken } : null;
}

/** The body of `POST /auth/refresh` and `POST /auth/logout`. */
export const refreshBody = (refreshToken: string) => ({ refreshToken });

/** The roles in the answer of `GET /me`: `{"roles": ["restaurant"]}`. Null when unreadable. */
export function rolesFromMe(json: unknown): string[] | null {
  const roles = (json as { roles?: unknown } | null | undefined)?.roles;
  return Array.isArray(roles) ? roles.filter(isText) : null;
}

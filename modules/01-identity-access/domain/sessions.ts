/**
 * PROPOSED (docs/decisions/014-session-tokens.md): the guide and the prompt give no numbers.
 */
export const SESSION_RULES = {
  /** An access token works this long, unless its session ends first. */
  accessMinutes: 15,
  /** A refresh token works this long. Each renewal starts the time again. */
  refreshDays: 30,
} as const;

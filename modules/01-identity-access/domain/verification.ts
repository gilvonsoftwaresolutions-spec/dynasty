import { randomInt } from 'node:crypto';

/** PROPOSED numbers: neither the guide nor the tasks name them. The team must confirm. */
export const VERIFICATION_RULES = Object.freeze({
  codeLength: 8,
  lifetimeMinutes: 30,
  /** Wrong tries before a code stops working. */
  maxAttempts: 5,
  /**
   * For one account, by email and by phone apart: the wait before another code, and the most
   * codes in one hour.
   */
  resendWaitSeconds: 60,
  maxPerHour: 5,
});

export const newCode = (): string =>
  String(randomInt(10 ** VERIFICATION_RULES.codeLength)).padStart(
    VERIFICATION_RULES.codeLength,
    '0',
  );

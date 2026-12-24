// Task 8: the second sign-in factor of staff. TOTP as in RFC 6238, with the settings that every
// authenticator app understands.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { STAFF_ROLES, type Role } from '@dm/contracts';

export const MFA_RULES = Object.freeze({
  issuer: 'Dynasty Metro',
  digits: 6,
  periodSeconds: 30,
  /** Codes of this many periods before and after now are accepted, for clocks that differ. */
  driftSteps: 1,
  secretBytes: 20,
  /** PROPOSED (docs/decisions/020-two-factor.md): neither the guide nor the task gives these. */
  recoveryCodes: 10,
  maxAttempts: 5,
  lockMinutes: 15,
});

/** Whether the session of a staff member has given the second factor. */
export type SecondFactor = 'not_set_up' | 'not_given' | 'given';

export const needsSecondFactor = (roles: readonly Role[]): boolean =>
  roles.some((role) => (STAFF_ROLES as readonly Role[]).includes(role));

/** All that a staff session may do before the second factor: give it, or sign out. */
const OPEN_BEFORE = /^(?:\/api\/v1)?\/auth\/(?:mfa\/enrol|mfa\/verify|logout)$/;

export const openBeforeSecondFactor = (method: string, route: string): boolean =>
  method === 'POST' && OPEN_BEFORE.test(route);

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let text = '';
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += BASE32[(value >> bits) & 31];
    }
  }
  return bits ? text + BASE32[(value << (5 - bits)) & 31] : text;
}

export const timeStep = (now: Date): number =>
  Math.floor(now.getTime() / 1000 / MFA_RULES.periodSeconds);

export function totp(secret: Uint8Array, step: number, digits: number = MFA_RULES.digits): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const number = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(number).padStart(digits, '0');
}

/**
 * The time step whose code this is, if it is near enough to now and later than the last one used.
 */
export function matchingStep(
  secret: Uint8Array,
  code: string,
  now: Date,
  lastUsedStep: number | null,
): number | undefined {
  const current = timeStep(now);
  for (let offset = -MFA_RULES.driftSteps; offset <= MFA_RULES.driftSteps; offset++) {
    const step = current + offset;
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const expected = Buffer.from(totp(secret, step));
    const given = Buffer.from(code);
    if (given.length === expected.length && timingSafeEqual(given, expected)) return step;
  }
  return undefined;
}

/**
 * The recovery codes of a secret, such as `ABCDE-FGH23`. Made from the secret, so that asking to
 * enrol again shows the same codes although only their hashes are saved. Whoever knows the secret
 * can already make sign-in codes, so this gives nothing more away.
 */
export const recoveryCodesOf = (secret: Uint8Array): string[] =>
  Array.from({ length: MFA_RULES.recoveryCodes }, (_, index) => {
    const bytes = createHmac('sha256', secret).update(`recovery:${index}`).digest();
    const text = base32(bytes).slice(0, 10);
    return `${text.slice(0, 5)}-${text.slice(5)}`;
  });

/** As typed, without spaces and dashes, in capitals. */
export const normalizeMfaCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase();

/** A normalized code is either from the app (digits) or a recovery code. */
export const MFA_CODE = /^(?:[0-9]{6}|[A-Z2-7]{10})$/;

export function otpauthUrl(account: string, secret: string): string {
  const issuer = encodeURIComponent(MFA_RULES.issuer);
  return (
    `otpauth://totp/${issuer}:${encodeURIComponent(account)}?secret=${secret}&issuer=${issuer}` +
    `&algorithm=SHA1&digits=${MFA_RULES.digits}&period=${MFA_RULES.periodSeconds}`
  );
}

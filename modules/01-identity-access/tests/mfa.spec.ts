import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  base32,
  matchingStep,
  needsSecondFactor,
  normalizeMfaCode,
  openBeforeSecondFactor,
  otpauthUrl,
  recoveryCodesOf,
  timeStep,
  totp,
} from '../domain/mfa.js';
import { KeyedMfaVault } from '../infrastructure/mfa-vault.js';

// The secret and the values of RFC 6238, appendix B (SHA-1, 8 digits).
const secret = Buffer.from('12345678901234567890');

describe('TOTP', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('gives the RFC 6238 code at %i seconds', (seconds, code) => {
    expect(totp(secret, timeStep(new Date(seconds * 1000)), 8)).toBe(code);
  });

  it('writes base32 as authenticator apps read it (RFC 4648)', () => {
    expect(base32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('accepts one period either side of now, and no code twice', () => {
    const now = new Date(1_000_000_000_000);
    const step = timeStep(now);
    for (const offset of [-1, 0, 1]) {
      expect(matchingStep(secret, totp(secret, step + offset), now, null)).toBe(step + offset);
    }
    for (const offset of [-2, 2]) {
      expect(matchingStep(secret, totp(secret, step + offset), now, null)).toBeUndefined();
    }
    expect(matchingStep(secret, totp(secret, step), now, step)).toBeUndefined();
    expect(matchingStep(secret, totp(secret, step - 1), now, step)).toBeUndefined();
    expect(matchingStep(secret, totp(secret, step + 1), now, step)).toBe(step + 1);
  });

  it('writes the address an authenticator app reads from a QR code', () => {
    expect(otpauthUrl('a+b@example.com', 'ABC')).toBe(
      'otpauth://totp/Dynasty%20Metro:a%2Bb%40example.com?secret=ABC&issuer=Dynasty%20Metro' +
        '&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('recovery codes', () => {
  it('are ten different codes, the same for the same secret', () => {
    const codes = recoveryCodesOf(secret);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    expect(recoveryCodesOf(secret)).toEqual(codes);
    expect(recoveryCodesOf(randomBytes(20))).not.toEqual(codes);
  });

  it('may be typed with spaces, dashes or small letters', () => {
    expect(normalizeMfaCode(' abcde-fgh23 ')).toBe('ABCDEFGH23');
    expect(normalizeMfaCode('123 456')).toBe('123456');
  });
});

describe('who needs the second factor, and where', () => {
  it('is every staff role and no other', () => {
    for (const role of ['admin', 'ops', 'finance', 'support'] as const) {
      expect(needsSecondFactor([role])).toBe(true);
    }
    expect(needsSecondFactor(['customer', 'rider', 'driver', 'restaurant'])).toBe(false);
    expect(needsSecondFactor([])).toBe(false);
  });

  it('leaves open only the addresses that give the factor or sign out', () => {
    for (const route of ['mfa/enrol', 'mfa/verify', 'logout']) {
      expect(openBeforeSecondFactor('POST', `/api/v1/auth/${route}`)).toBe(true);
      expect(openBeforeSecondFactor('GET', `/api/v1/auth/${route}`)).toBe(false);
    }
    for (const route of ['/api/v1/me', '/api/v1/auth/password/change', '/x/auth/logout', '']) {
      expect(openBeforeSecondFactor('POST', route)).toBe(false);
    }
  });
});

describe('the vault', () => {
  const vault = new KeyedMfaVault('a'.repeat(32));

  it('seals a secret for one user and one key only', () => {
    const sealed = vault.seal(secret, 'user-1');
    expect(vault.open(sealed, 'user-1')).toEqual(secret);
    expect(vault.seal(secret, 'user-1')).not.toBe(sealed);
    expect(() => vault.open(sealed, 'user-2')).toThrow();
    expect(() => new KeyedMfaVault('b'.repeat(32)).open(sealed, 'user-1')).toThrow();
    const changed = Buffer.from(sealed, 'base64');
    changed[changed.length - 1]! ^= 1;
    expect(() => vault.open(changed.toString('base64'), 'user-1')).toThrow();
  });

  it('hashes a code differently for each user', () => {
    expect(vault.hashCode('X', 'user-1')).toBe(vault.hashCode('X', 'user-1'));
    expect(vault.hashCode('X', 'user-1')).not.toBe(vault.hashCode('X', 'user-2'));
  });

  it('refuses a short key', () => {
    expect(() => new KeyedMfaVault('short')).toThrow();
  });
});

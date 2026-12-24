import { describe, expect, it } from 'vitest';
import { normalizeEmail, normalizePhone } from '../domain/identifiers.js';

describe('identifiers', () => {
  it.each(['0712345678', '254712345678', '+254712345678', '0712 345-678'])(
    'writes %s one way',
    (typed) => expect(normalizePhone(typed)).toBe('+254712345678'),
  );

  it('accepts 01 numbers and other countries', () => {
    expect(normalizePhone('0110000000')).toBe('+254110000000');
    expect(normalizePhone('+447911123456')).toBe('+447911123456');
  });

  it.each(['', 'abc', '712345678', '+2540712345678', '+25471234567', '0812345678'])(
    'refuses "%s"',
    (typed) => expect(normalizePhone(typed)).toBeUndefined(),
  );

  it('ignores case and outer spaces in an email', () => {
    expect(normalizeEmail('  Jane@Example.COM ')).toBe('jane@example.com');
  });
});

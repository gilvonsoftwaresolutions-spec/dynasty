import { describe, expect, it } from 'vitest';
import { withoutSecrets } from '../domain/redaction.js';

describe('values before they are stored', () => {
  it.each([
    'password',
    'passwordHash',
    'password_hash',
    'refreshToken',
    'apiKey',
    'mfaSecret',
    'otp',
    'code',
    'codeHash',
    'recoveryCodes',
    'privateKey',
    'signature',
    'authorization',
    'pin',
    'phone',
    'email',
  ])('hides %s, also when nested', (field) => {
    const stored = withoutSecrets({
      [field]: 'hidden-value',
      nested: [{ [field]: 'hidden-value' }],
    });
    expect(JSON.stringify(stored)).not.toContain('hidden-value');
    expect(stored[field]).toBe('[masked]');
  });

  it('hides secrets written inside other text', () => {
    const stored = withoutSecrets({
      note: 'call 0712 345 678 with password=hunter2 and Bearer abc.def',
    });
    expect(stored['note']).not.toMatch(/0712|hunter2|abc\.def/);
  });

  it('keeps what an audit needs', () => {
    const values = {
      roles: ['admin'],
      status: 'confirmed',
      amount: 25000,
      roleCode: 'ops',
      userId: '00000000-0000-4000-8000-000000000001',
      active: false,
      note: null,
    };
    expect(withoutSecrets(values)).toEqual(values);
  });

  it('removes what PostgreSQL cannot store and leaves the original alone', () => {
    const values = { note: 'a\0b\uD800', password: 'x' };
    expect(withoutSecrets(values)['note']).toBe('ab\uFFFD');
    expect(values.password).toBe('x');
  });
});

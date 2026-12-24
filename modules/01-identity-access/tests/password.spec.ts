import { describe, expect, it } from 'vitest';
import { ScryptPasswordHasher } from '../infrastructure/scrypt-password-hasher.js';

describe('password hashing', () => {
  const hasher = new ScryptPasswordHasher();

  it('is salted, memory-hard and verifiable', async () => {
    const [one, two] = await Promise.all([hasher.hash('pass word 1'), hasher.hash('pass word 1')]);
    expect(one).toMatch(/^scrypt\$65536\$8\$2\$/);
    expect(one).not.toBe(two);
    expect(one).not.toContain('pass word 1');
    expect(await hasher.verify('pass word 1', one)).toBe(true);
    expect(await hasher.verify('pass word 2', one)).toBe(false);
  });

  it('refuses when there is no hash or an unknown one', async () => {
    expect(await hasher.verify('anything', undefined)).toBe(false);
    expect(await hasher.verify('anything', 'plain$anything')).toBe(false);
  });
});

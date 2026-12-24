import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { PasswordHasher } from '../application/accounts.js';

/** scrypt is memory-hard. These settings use 64 MiB for each hash. */
const COST = { N: 2 ** 16, r: 8, p: 2 };
const KEY_BYTES = 32;
const SALT_BYTES = 16;

function derive(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  // Node refuses to use more than 32 MiB unless told otherwise.
  const maxmem = 256 * cost.N * cost.r;
  return new Promise((resolve, reject) =>
    // The same characters typed on different devices must give the same hash.
    scrypt(password.normalize('NFKC'), salt, KEY_BYTES, { ...cost, maxmem }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

/** Stored as scrypt$N$r$p$salt$hash, so the cost can be raised later without breaking logins. */
export class ScryptPasswordHasher implements PasswordHasher {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const key = await derive(password, salt, COST);
    const { N, r, p } = COST;
    return ['scrypt', N, r, p, salt.toString('base64'), key.toString('base64')].join('$');
  }

  async verify(password: string, storedHash: string | undefined): Promise<boolean> {
    if (storedHash === undefined) {
      await derive(password, randomBytes(SALT_BYTES), COST);
      return false;
    }
    const [name, N, r, p, salt, hash] = storedHash.split('$');
    if (name !== 'scrypt' || !salt || !hash) return false;
    const expected = Buffer.from(hash, 'base64');
    const cost = { N: Number(N), r: Number(r), p: Number(p) };
    const actual = await derive(password, Buffer.from(salt, 'base64'), cost);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}

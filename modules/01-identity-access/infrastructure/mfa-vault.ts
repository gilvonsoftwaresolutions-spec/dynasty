import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import type { MfaVault } from '../application/mfa.service.js';

const IV_BYTES = 12;
const TAG_BYTES = 16;

/** AES-256-GCM for secrets and HMAC-SHA256 for codes, with two keys made from one setting. */
export class KeyedMfaVault implements MfaVault {
  private readonly encryptionKey: Buffer;
  private readonly hashKey: Buffer;

  constructor(key: string) {
    if (key.length < 32) throw new Error('The second-factor key needs at least 32 characters');
    const derive = (use: string) => createHmac('sha256', key).update(use).digest();
    this.encryptionKey = derive('mfa:encrypt');
    this.hashKey = derive('mfa:hash');
  }

  seal(secret: Buffer, userId: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    // Bound to the user, so a row copied to another account cannot be opened.
    cipher.setAAD(Buffer.from(userId));
    const body = Buffer.concat([cipher.update(secret), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }

  open(sealed: string, userId: string): Buffer {
    const data = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey,
      data.subarray(0, IV_BYTES),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
  }

  hashCode(code: string, userId: string): string {
    return createHmac('sha256', this.hashKey).update(`${userId}:${code}`).digest('hex');
  }
}

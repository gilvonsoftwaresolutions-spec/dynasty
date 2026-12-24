import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

/** Reads a PEM private key of the expected type. Errors never contain the key. */
export function readPrivateKey(pem: string, type: 'rsa' | 'ec', name: string): KeyObject {
  let key: KeyObject | undefined;
  try {
    key = createPrivateKey(pem);
  } catch {
    // Reported below, without the library's message.
  }
  const rightCurve = type !== 'ec' || key?.asymmetricKeyDetails?.namedCurve === 'prime256v1';
  if (key?.asymmetricKeyType !== type || !rightCurve) {
    throw new Error(`${name} is not a usable ${type === 'rsa' ? 'RSA' : 'P-256'} private key`);
  }
  return key;
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A signed token: RS256 for an RSA key (Google), ES256 for a P-256 key (Apple). */
export function signJwt(header: object, claims: object, key: KeyObject): string {
  const algorithm = key.asymmetricKeyType === 'rsa' ? 'RS256' : 'ES256';
  const content = `${encode({ alg: algorithm, typ: 'JWT', ...header })}.${encode(claims)}`;
  const signature = sign('sha256', Buffer.from(content), { key, dsaEncoding: 'ieee-p1363' });
  return `${content}.${signature.toString('base64url')}`;
}

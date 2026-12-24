import { createHmac, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { JwtAccessTokens } from '../infrastructure/jwt-access-tokens.js';

const secret = 'test-only-signing-secret-0123456789'; // secret-scan: allow (made up)
const session = { userId: randomUUID(), sessionId: randomUUID() };
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('access tokens', () => {
  let now = Date.parse('2026-12-22T12:00:00Z');
  const tokens = new JwtAccessTokens(secret, () => now);

  it('names the user and session until it expires', () => {
    const token = tokens.issue(session);
    now += 15 * 60_000 - 1000;
    expect(tokens.verify(token)).toEqual(session);
    now += 1000;
    expect(tokens.verify(token)).toBeUndefined();
  });

  it('refuses a changed, unsigned or foreign token', () => {
    const token = tokens.issue(session);
    const [header, payload, signature] = token.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString()) as object;
    const forged = encode({ ...claims, sub: randomUUID() });
    const unsigned = encode({ alg: 'none', typ: 'JWT' });
    for (const bad of [
      `${header}.${forged}.${signature}`,
      `${unsigned}.${payload}.`,
      `${unsigned}.${payload}.${signature}`,
      `${header}.${payload}`,
      `${token}.more`,
      `${token.slice(0, -2)}`,
      new JwtAccessTokens('another-signing-secret-0123456789abc', () => now).issue(session),
      '',
    ]) {
      expect(tokens.verify(bad), bad).toBeUndefined();
    }
  });

  it('refuses a signed token without an expiry time or proper ids', () => {
    const header = encode({ alg: 'HS256', typ: 'JWT' });
    for (const claims of [
      { sub: session.userId, sid: session.sessionId },
      { sub: 'someone', sid: session.sessionId, exp: now / 1000 + 60 },
    ]) {
      const signed = `${header}.${encode(claims)}`;
      const signature = createHmac('sha256', secret).update(signed).digest('base64url');
      expect(tokens.verify(`${signed}.${signature}`)).toBeUndefined();
    }
  });

  it('needs a long secret', () => {
    expect(() => new JwtAccessTokens('short')).toThrow();
  });
});

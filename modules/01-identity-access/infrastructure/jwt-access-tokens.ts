import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AccessTokens, SessionRef } from '../application/sessions.js';
import { SESSION_RULES } from '../domain/sessions.js';

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The only header we write, and the only one we accept, so the algorithm cannot be chosen. */
const HEADER = encode({ alg: 'HS256', typ: 'JWT' });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Short-lived JSON Web Tokens signed with HMAC-SHA256. They hold ids only. */
export class JwtAccessTokens implements AccessTokens {
  constructor(
    private readonly secret: string,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (secret.length < 32) throw new Error('The signing secret needs at least 32 characters');
  }

  issue({ userId, sessionId }: SessionRef): string {
    const iat = Math.floor(this.now() / 1000);
    const exp = iat + SESSION_RULES.accessMinutes * 60;
    const signed = `${HEADER}.${encode({ sub: userId, sid: sessionId, iat, exp })}`;
    return `${signed}.${this.sign(signed)}`;
  }

  verify(token: string): SessionRef | undefined {
    const [header, payload, signature, ...rest] = token.split('.');
    if (header !== HEADER || !payload || !signature || rest.length > 0) return undefined;
    const expected = Buffer.from(this.sign(`${header}.${payload}`));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    // Signed by us, so it is the JSON we wrote.
    const { sub, sid, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      sub?: unknown;
      sid?: unknown;
      exp?: unknown;
    };
    if (typeof exp !== 'number' || this.now() >= exp * 1000) return undefined;
    if (typeof sub !== 'string' || typeof sid !== 'string') return undefined;
    return UUID.test(sub) && UUID.test(sid) ? { userId: sub, sessionId: sid } : undefined;
  }

  private sign(text: string): string {
    return createHmac('sha256', this.secret).update(text).digest('base64url');
  }
}

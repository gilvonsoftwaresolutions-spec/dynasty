import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DomainError, type Role } from '@dm/contracts';
import type { SecondFactor } from '../domain/mfa.js';
import { SESSION_RULES } from '../domain/sessions.js';

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

/** Whose sign-in it is. `sessionId` is the refresh token family. */
export interface SessionRef {
  userId: string;
  sessionId: string;
}

export type Rotation =
  | ({ outcome: 'rotated' } & SessionRef)
  /** A token that was already used or revoked came back. Its whole family is now revoked. */
  | ({ outcome: 'reused' } & SessionRef)
  | { outcome: 'refused' };

export interface ActiveSession {
  roles: readonly Role[];
  secondFactor: SecondFactor;
}

export interface NewRefreshToken {
  tokenHash: string;
  lifetimeSeconds: number;
}

export interface SessionStore {
  /**
   * Saves the first token of a new family. False if the account is not active, or its password
   * hash is no longer the one that was checked.
   */
  open(session: SessionRef & NewRefreshToken, passwordHash: string): Promise<boolean>;
  /**
   * Replaces a token with a new one of the same family, once: of two calls with the same token,
   * even at the same moment, the second is `reused`.
   */
  rotate(oldHash: string, next: NewRefreshToken): Promise<Rotation>;
  /** Revokes every token of one session of this user. */
  revoke(session: SessionRef): Promise<void>;
  /**
   * The roles the account holds now, if it is active and the session can still be renewed, and
   * whether this session gave the second factor. A staff member whose roles were all taken away
   * gets an empty list.
   */
  findActive(session: SessionRef): Promise<ActiveSession | undefined>;
}

export interface AccessTokens {
  issue(session: SessionRef): string;
  /** Undefined unless we signed it and it has not expired. */
  verify(token: string): SessionRef | undefined;
}

/** One text for every refused renewal, so it does not say what is wrong with the token. */
export const REFRESH_REFUSED = 'Please sign in again';

/** A fast hash is enough: the token is 256 random bits, so it cannot be guessed. */
const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

function newRefreshToken() {
  const token = randomBytes(32).toString('base64url');
  const saved: NewRefreshToken = {
    tokenHash: hashOf(token),
    lifetimeSeconds: SESSION_RULES.refreshDays * 24 * 60 * 60,
  };
  return { token, saved };
}

export class SessionService {
  constructor(
    private readonly store: SessionStore,
    private readonly accessTokens: AccessTokens,
    /** Told about a reused token: someone may hold a copy of it. */
    private readonly onReuse: (session: SessionRef) => void = () => {},
  ) {}

  /** A new sign-in. Undefined if the password or account changed since it was checked. */
  async start(userId: string, passwordHash: string): Promise<SessionTokens | undefined> {
    const session = { userId, sessionId: randomUUID() };
    const { token, saved } = newRefreshToken();
    if (!(await this.store.open({ ...session, ...saved }, passwordHash))) return undefined;
    const signed = this.accessTokens.issue(session);
    return { accessToken: signed, refreshToken: token };
  }

  async refresh(refreshToken: string): Promise<SessionTokens> {
    const { token, saved } = newRefreshToken();
    const rotation = await this.store.rotate(hashOf(refreshToken), saved);
    if (rotation.outcome !== 'rotated') {
      if (rotation.outcome === 'reused') this.onReuse(rotation);
      throw new DomainError('NOT_SIGNED_IN', REFRESH_REFUSED);
    }
    const signed = this.accessTokens.issue(rotation);
    return { accessToken: signed, refreshToken: token };
  }

  logout(session: SessionRef): Promise<void> {
    return this.store.revoke(session);
  }

  /**
   * Who an access token belongs to. The database is asked too, so that logout, a revoked family
   * a blocked account or a changed role take effect on the next request, not when the token expires.
   */
  async authenticate(accessToken: string): Promise<(SessionRef & ActiveSession) | undefined> {
    const session = this.accessTokens.verify(accessToken);
    if (!session) return undefined;
    const active = await this.store.findActive(session);
    return active && { ...session, ...active };
  }
}

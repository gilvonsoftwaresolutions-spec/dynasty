import type { TokenSource } from '../api/client';
import { ServerError, SessionExpiredError } from '../api/errors';
import type { DynastyApi } from '../api/generated/dynasty-api.g';
import { refreshBody, tokensFrom, type SessionTokens } from './auth-shapes';
import type { StoredSession, TokenStore } from './token-store';

/** Runs `task` while no other tab of this website runs one. */
export type Lock = <T>(task: () => Promise<T>) => Promise<T>;

export const browserLock: Lock = (task) =>
  typeof navigator !== 'undefined' && navigator.locks
    ? (navigator.locks.request('dm.restaurant.refresh', task) as ReturnType<typeof task>)
    : task();

/**
 * Holds the sign-in and renews it. A refresh token can be used only once (task 5 ends the whole
 * sign-in when one is used twice), so tabs take turns and reuse what another tab already renewed.
 */
export class SessionManager implements TokenSource {
  /** Called when this tab ends the session without the user asking for it. */
  onExpired: () => void = () => {};

  private refreshing: { sessionId: string; token: Promise<string> } | null = null;

  constructor(
    private readonly store: TokenStore,
    /** Must send no token, or renewing could call itself. */
    private readonly api: DynastyApi,
    private readonly lock: Lock = browserLock,
  ) {}

  current(): StoredSession | null {
    return this.store.read();
  }

  signIn(tokens: SessionTokens): void {
    const sessionId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    this.store.write({ ...tokens, sessionId });
  }

  forget(): void {
    this.store.clear();
  }

  expire(token: string): void {
    if (this.store.read()?.accessToken !== token) return;
    this.end();
  }

  refresh(staleToken: string, sessionId: string): Promise<string> {
    if (this.refreshing?.sessionId === sessionId) return this.refreshing.token;

    const token = this.lock(() => this.renew(staleToken, sessionId)).finally(() => {
      if (this.refreshing?.token === token) this.refreshing = null;
    });
    this.refreshing = { sessionId, token };
    return token;
  }

  private async renew(staleToken: string, sessionId: string): Promise<string> {
    const before = this.sessionStill(sessionId);
    // Already renewed, by another call or another tab.
    if (before.accessToken !== staleToken) return before.accessToken;

    let answer: unknown;
    try {
      answer = await this.api.postAuthRefresh({ body: refreshBody(before.refreshToken) });
    } catch (error) {
      // Only a clear refusal ends the session. A busy or broken server, like having no
      // internet, leaves the user signed in.
      if (!(error instanceof ServerError) || ![400, 401, 403].includes(error.status)) throw error;
      const now = this.sessionStill(sessionId);
      if (now.refreshToken !== before.refreshToken) return now.accessToken;
      this.end();
      throw new SessionExpiredError();
    }

    const tokens = tokensFrom(answer);
    if (!tokens) throw new ServerError(200);
    // The user may have signed out while the server was answering.
    this.sessionStill(sessionId);
    this.store.write({ ...tokens, sessionId });
    return tokens.accessToken;
  }

  private sessionStill(sessionId: string): StoredSession {
    const session = this.store.read();
    if (session?.sessionId !== sessionId) throw new SessionExpiredError();
    return session;
  }

  private end(): void {
    this.store.clear();
    this.onExpired();
  }
}

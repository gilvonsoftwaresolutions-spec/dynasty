import {
  ApiException,
  MissingApiAddressError,
  ServerError,
  SessionExpiredError,
} from '../api/errors';
import type { DynastyApi } from '../api/generated/dynasty-api.g';
import { refreshBody, rolesFromMe, type SessionTokens } from './auth-shapes';
import type { SessionManager } from './session-manager';

/** The role this website is for. */
export const RESTAURANT_ROLE = 'restaurant';

export type SessionState =
  | { status: 'starting' }
  | { status: 'signed-out' }
  | { status: 'ready'; sessionId: string }
  /** Signed in, but the account may not use this website. */
  | { status: 'no-access' }
  /** The account could not be checked. The sign-in is kept. */
  | { status: 'unavailable'; error: ApiException };

/**
 * Decides which screens the user sees. The server still checks every request; this only avoids
 * showing screens that would be refused.
 */
export class SessionController {
  private state: SessionState = { status: 'starting' };
  private readonly listeners = new Set<() => void>();
  private check = 0;

  constructor(
    private readonly manager: SessionManager,
    /** Sends the signed-in user's token. */
    private readonly api: DynastyApi,
    private readonly hasApiAddress: boolean,
  ) {
    manager.onExpired = () => this.set({ status: 'signed-out' });
  }

  getState = (): SessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Checks the saved sign-in with the server. Also used to try again. */
  start = async (): Promise<void> => {
    const check = ++this.check;
    if (!this.hasApiAddress) {
      this.set({ status: 'unavailable', error: new MissingApiAddressError() });
      return;
    }
    const session = this.manager.current();
    if (!session) {
      this.set({ status: 'signed-out' });
      return;
    }
    this.set({ status: 'starting' });
    const next = await this.checkAccount(session.sessionId);
    // Ignore the answer if the user signed in or out in the meantime.
    if (check === this.check && this.manager.current()?.sessionId === session.sessionId) {
      this.set(next);
    }
  };

  /** Call with the tokens of a successful sign-in (task 271). */
  signIn = async (tokens: SessionTokens): Promise<void> => {
    this.manager.signIn(tokens);
    await this.start();
  };

  signOut = async (): Promise<void> => {
    const session = this.manager.current();
    if (session) {
      try {
        await this.api.postAuthLogout({ body: refreshBody(session.refreshToken) });
      } catch {
        // The browser must forget the sign-in even if the server cannot be told.
      }
    }
    this.check++;
    this.manager.forget();
    this.set({ status: 'signed-out' });
  };

  /** Another tab signed in or out. A renewed token needs nothing. */
  syncWithStore = (): void => {
    const session = this.manager.current();
    const state = this.state;
    if (!session) {
      this.check++;
      this.set({ status: 'signed-out' });
    } else if (state.status !== 'ready' || state.sessionId !== session.sessionId) {
      void this.start();
    }
  };

  private async checkAccount(sessionId: string): Promise<SessionState> {
    try {
      const roles = rolesFromMe(await this.api.getMe());
      if (!roles) return { status: 'unavailable', error: new ServerError(200) };
      return roles.includes(RESTAURANT_ROLE)
        ? { status: 'ready', sessionId }
        : { status: 'no-access' };
    } catch (error) {
      if (error instanceof SessionExpiredError) return { status: 'signed-out' };
      if (error instanceof ServerError && error.status === 403) return { status: 'no-access' };
      if (error instanceof ApiException) return { status: 'unavailable', error };
      throw error;
    }
  }

  private set(state: SessionState): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }
}

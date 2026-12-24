import { tokensFrom, type SessionTokens } from './auth-shapes';

export interface StoredSession extends SessionTokens {
  /** Made at sign-in and kept while tokens are renewed. */
  sessionId: string;
}

export interface TokenStore {
  read(): StoredSession | null;
  write(session: StoredSession): void;
  clear(): void;
}

export const STORAGE_KEY = 'dm.restaurant.session';

/**
 * Keeps the sign-in in the browser's storage, shared by all tabs, so a restaurant stays signed in.
 * Any script on this site can read it, so the site must not load third-party scripts.
 * If the browser refuses to save, the sign-in lasts until the tab is closed.
 */
export class BrowserTokenStore implements TokenStore {
  private unsaved: { session: StoredSession | null } | null = null;

  constructor(private readonly storage: () => Storage = () => window.localStorage) {}

  read(): StoredSession | null {
    if (this.unsaved) return this.unsaved.session;
    try {
      const text = this.storage().getItem(STORAGE_KEY);
      if (text === null) return null;
      const json = JSON.parse(text) as { sessionId?: unknown };
      const tokens = tokensFrom(json);
      return tokens && typeof json.sessionId === 'string'
        ? { ...tokens, sessionId: json.sessionId }
        : null;
    } catch {
      return null;
    }
  }

  write(session: StoredSession): void {
    try {
      this.storage().setItem(STORAGE_KEY, JSON.stringify(session));
      this.unsaved = null;
    } catch {
      this.unsaved = { session };
    }
  }

  clear(): void {
    try {
      this.storage().removeItem(STORAGE_KEY);
      this.unsaved = null;
    } catch {
      this.unsaved = { session: null };
    }
  }
}

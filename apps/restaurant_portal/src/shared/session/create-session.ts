import { createSender } from '../api/client';
import { createDynastyApi } from '../api/generated/dynasty-api.g';
import { SessionController } from './session-controller';
import { browserLock, SessionManager, type Lock } from './session-manager';
import { BrowserTokenStore, type TokenStore } from './token-store';

export interface SessionOptions {
  baseUrl: string | null;
  store?: TokenStore;
  fetch?: typeof fetch;
  lock?: Lock;
}

/** Wires the API client and the session together. */
export function createSession(options: SessionOptions) {
  const { baseUrl, fetch, store = new BrowserTokenStore(), lock = browserLock } = options;
  const publicApi = createDynastyApi(createSender({ baseUrl, fetch }));
  const manager = new SessionManager(store, publicApi, lock);
  const api = createDynastyApi(createSender({ baseUrl, fetch, tokens: manager }));
  const controller = new SessionController(manager, api, baseUrl !== null);
  return {
    /** For signed-in screens. */
    api,
    /** For sign-up, sign-in and other addresses that must not send a token. */
    publicApi,
    controller,
  };
}

export type Session = ReturnType<typeof createSession>;

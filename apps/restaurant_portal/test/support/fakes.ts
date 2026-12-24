import { createSession } from '@/shared/session/create-session';
import type { Lock } from '@/shared/session/session-manager';
import { BrowserTokenStore } from '@/shared/session/token-store';

export const API = 'https://api.test/api/v1';

export function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
  };
}

/** Like the browser's Web Locks: one task at a time, shared by every "tab" given the same lock. */
export function sharedLock(): Lock {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const next = last.then(task, task);
    last = next.catch(() => {});
    return next;
  };
}

export const json = (status: number, body?: unknown, headers?: Record<string, string>) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });

export const apiError = (status: number, code: string, message = code) =>
  json(status, { error: { code, message } });

/**
 * A stand-in for the server: `GET /me` and `/auth/refresh` behave as auth-shapes.ts assumes,
 * and a refresh token works only once.
 */
export interface FakeServer {
  roles: string[];
  access: string;
  refresh: string;
  refreshes: number;
  calls: { method: string; path: string; headers: Record<string, string>; body?: string }[];
  /** Return a response here to replace the normal one. */
  override?: (path: string) => Response | Promise<Response> | undefined;
  expireAccessToken(): void;
  fetch: typeof fetch;
  count(path: string): number;
}

export function fakeServer(options: { roles?: string[] } = {}): FakeServer {
  const server: FakeServer = {
    roles: options.roles ?? ['restaurant'],
    access: 'access-1',
    refresh: 'refresh-1',
    refreshes: 0,
    calls: [] as { method: string; path: string; headers: Record<string, string>; body?: string }[],
    /** Return a response here to replace the normal one. */
    override: undefined as ((path: string) => Response | Promise<Response> | undefined) | undefined,
    expireAccessToken() {
      server.access = `access-${++server.refreshes + 1}-not-issued`;
    },
    fetch: async (input, init) => {
      const path = String(input).slice(API.length);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body as string | undefined;
      server.calls.push({ method: init?.method ?? 'GET', path, headers, body });
      const replaced = await server.override?.(path);
      if (replaced) return replaced;

      if (path === '/auth/refresh') {
        if ((JSON.parse(body ?? '{}') as { refreshToken?: string }).refreshToken !== server.refresh)
          return apiError(401, 'NOT_SIGNED_IN');
        const n = ++server.refreshes + 1;
        server.access = `access-${n}`;
        server.refresh = `refresh-${n}`;
        return json(200, { accessToken: server.access, refreshToken: server.refresh });
      }
      if (headers['authorization'] !== `Bearer ${server.access}`)
        return apiError(401, 'NOT_SIGNED_IN');
      if (path === '/me') return json(200, { roles: server.roles });
      return json(200, {});
    },
    count: (path) => server.calls.filter((c) => c.path === path).length,
  };
  return server;
}

export const TOKENS = { accessToken: 'access-1', refreshToken: 'refresh-1' };

export function testSession(
  server = fakeServer(),
  { signedIn = true, storage = memoryStorage(), lock = sharedLock() } = {},
) {
  const store = new BrowserTokenStore(() => storage);
  if (signedIn && !store.read()) store.write({ ...TOKENS, sessionId: 'session-1' });
  const session = createSession({ baseUrl: API, store, fetch: server.fetch, lock });
  return { server, store, storage, lock, ...session };
}

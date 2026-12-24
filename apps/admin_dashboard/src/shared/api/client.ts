import {
  isErrorCode,
  MissingApiAddressError,
  NetworkError,
  ServerError,
  SessionExpiredError,
} from './errors';
import type { ApiRequest, ApiSender } from './generated/dynasty-api.g';

/** Where the sign-in token comes from, and how it is renewed. */
export interface TokenSource {
  /** Null when signed out. `sessionId` changes whenever somebody signs in. */
  current(): { sessionId: string; accessToken: string } | null;
  /** A token newer than `staleToken`, renewing at most once however many calls ask. */
  refresh(staleToken: string, sessionId: string): Promise<string>;
  /** Ends the session because the server refused `token` even after renewing it. */
  expire(token: string): void;
}

export interface SenderOptions {
  /** Null when the address is not set. */
  baseUrl: string | null;
  /** Left out for a sender that never sends a token. */
  tokens?: TokenSource;
  /** Called when the server refuses a signed-in request as not allowed. */
  onForbidden?: (path: string) => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createSender(options: SenderOptions): ApiSender {
  const { baseUrl, tokens, timeoutMs = 20_000 } = options;
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function exchange(request: ApiRequest, token: string | null) {
    if (!baseUrl) throw new MissingApiAddressError();
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) query.set(name, String(value));
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    if (request.idempotencyKey) headers['idempotency-key'] = request.idempotencyKey;
    if (token) headers['authorization'] = `Bearer ${token}`;

    try {
      const response = await doFetch(`${baseUrl}${request.path}${query.size ? `?${query}` : ''}`, {
        method: request.method,
        headers,
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
        // The token travels in the header only. No cookies are used.
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { response, text: await response.text() };
    } catch {
      throw new NetworkError();
    }
  }

  function decode({ response, text }: { response: Response; text: string }): unknown {
    let json: unknown;
    let readable = true;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        readable = false;
      }
    }
    if (response.ok && readable) return json;

    const error = (json as { error?: Record<string, unknown> } | undefined)?.error;
    const { code, message, details } = error ?? {};
    const retryAfter = Number(response.headers.get('retry-after') ?? undefined);
    throw new ServerError(
      response.status,
      isErrorCode(code) ? code : undefined,
      typeof message === 'string' ? message : undefined,
      typeof details === 'object' && details !== null
        ? (details as Record<string, unknown>)
        : undefined,
      Number.isFinite(retryAfter) ? retryAfter : undefined,
    );
  }

  return async (request) => {
    const source = request.authenticated === false ? undefined : tokens;
    if (!source) return decode(await exchange(request, null));

    const session = source.current();
    if (!session) throw new SessionExpiredError();

    let reply = await exchange(request, session.accessToken);
    if (reply.response.status === 401) {
      // The server refused the request without acting on it, so it is safe to send it once more.
      const fresh = await source.refresh(session.accessToken, session.sessionId);
      reply = await exchange(request, fresh);
      if (reply.response.status === 401) {
        source.expire(fresh);
        throw new SessionExpiredError();
      }
    }
    if (reply.response.status === 403) options.onForbidden?.(request.path);
    return decode(reply);
  };
}

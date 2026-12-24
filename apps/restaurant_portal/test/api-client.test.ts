import { describe, expect, it } from 'vitest';
import { createSender } from '@/shared/api/client';
import {
  errorText,
  fieldErrors,
  MissingApiAddressError,
  NetworkError,
  ServerError,
  SessionExpiredError,
} from '@/shared/api/errors';
import { API, apiError, fakeServer, json, sharedLock, testSession } from './support/fakes';

describe('API client', () => {
  it('sends the token, query, body and idempotency key, and no cookies', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const send = createSender({
      baseUrl: API,
      fetch: async (url, init) => {
        seen = { url: String(url), init: init! };
        return json(200, {});
      },
    });
    await send({
      method: 'POST',
      path: '/x',
      query: { page: 2, skip: undefined },
      body: { a: 1 },
      idempotencyKey: 'k',
    });
    expect(seen?.url).toBe(`${API}/x?page=2`);
    expect(seen?.init).toMatchObject({ method: 'POST', body: '{"a":1}', credentials: 'omit' });
    expect(seen?.init.headers).toMatchObject({
      'content-type': 'application/json',
      'idempotency-key': 'k',
    });
  });

  it('sends no token to public addresses', async () => {
    const { publicApi, server } = testSession();
    await publicApi.getHealth().catch(() => {});
    expect(server.calls[0]?.headers['authorization']).toBeUndefined();
  });

  it('renews an expired token once for many calls, then repeats them', async () => {
    const { api, server, store } = testSession();
    server.expireAccessToken();
    await Promise.all([api.getMe(), api.getMe(), api.getRestaurantsMe()]);
    expect(server.count('/auth/refresh')).toBe(1);
    expect(store.read()?.accessToken).toBe(server.access);
  });

  it('renews once when two tabs notice at the same time', async () => {
    const server = fakeServer();
    const lock = sharedLock();
    const first = testSession(server, { lock });
    const second = testSession(server, { lock, storage: first.storage });
    server.expireAccessToken();
    await Promise.all([first.api.getMe(), second.api.getMe()]);
    expect(server.count('/auth/refresh')).toBe(1);
    expect(second.store.read()?.refreshToken).toBe(server.refresh);
  });

  it('ends the session when renewing is refused', async () => {
    const { api, server, store, controller } = testSession();
    await controller.start();
    server.expireAccessToken();
    server.refresh = 'revoked';
    await expect(api.getMe()).rejects.toThrow(SessionExpiredError);
    expect(store.read()).toBeNull();
    expect(controller.getState().status).toBe('signed-out');
  });

  it('ends the session when a renewed token is refused too', async () => {
    const { api, server, store } = testSession();
    server.override = (path) => (path === '/me' ? apiError(401, 'NOT_SIGNED_IN') : undefined);
    await expect(api.getMe()).rejects.toThrow(SessionExpiredError);
    expect(server.count('/me')).toBe(2);
    expect(store.read()).toBeNull();
  });

  it.each([429, 500, 503])('stays signed in when renewing answers %i', async (status) => {
    const { api, server, store } = testSession();
    server.expireAccessToken();
    server.override = (path) =>
      path === '/auth/refresh' ? apiError(status, 'INTERNAL_ERROR') : undefined;
    await expect(api.getMe()).rejects.toMatchObject({ status });
    expect(store.read()?.refreshToken).toBe('refresh-1');
  });

  it('does not bring back a sign-in that ended while renewing', async () => {
    const { api, server, store } = testSession();
    server.expireAccessToken();
    server.override = (path) => {
      if (path === '/auth/refresh') store.clear();
      return undefined;
    };
    await expect(api.getMe()).rejects.toThrow(SessionExpiredError);
    expect(store.read()).toBeNull();
  });

  it('reads the error body and field messages', async () => {
    const send = createSender({
      baseUrl: API,
      fetch: async () =>
        json(
          400,
          {
            error: {
              code: 'VALIDATION_FAILED',
              message: 'The request is not valid',
              details: { fields: { name: 'required' } },
            },
          },
          { 'retry-after': '7' },
        ),
    });
    const error = await send({ method: 'GET', path: '/x' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', retryAfterSeconds: 7 });
    expect(fieldErrors(error)).toEqual({ name: 'required' });
    expect(errorText(error)).toBe('The request is not valid');
  });

  it('reports no connection, unreadable answers and a missing address', async () => {
    const get = { method: 'GET', path: '/x' } as const;
    const offline = createSender({
      baseUrl: API,
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(offline(get)).rejects.toThrow(NetworkError);
    const html = createSender({ baseUrl: API, fetch: async () => new Response('<html>') });
    await expect(html(get)).rejects.toThrow(ServerError);
    await expect(createSender({ baseUrl: null })(get)).rejects.toThrow(MissingApiAddressError);
    expect(errorText(new ServerError(500, 'INTERNAL_ERROR', 'details'))).not.toContain('details');
  });
});

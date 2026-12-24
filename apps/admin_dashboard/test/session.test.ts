import { describe, expect, it } from 'vitest';
import { BrowserTokenStore, STORAGE_KEY } from '@/shared/session/token-store';
import { apiError, fakeServer, json, memoryStorage, testSession, TOKENS } from './support/fakes';

describe('who may enter', () => {
  it('is signed out without a saved sign-in, and asks the server nothing', async () => {
    const { controller, server } = testSession(fakeServer(), { signedIn: false });
    await controller.start();
    expect(controller.getState().status).toBe('signed-out');
    expect(server.calls).toHaveLength(0);
  });

  it.each(['admin', 'ops', 'finance', 'support'])('lets a %s account in', async (role) => {
    const { controller } = testSession(fakeServer({ roles: [role] }));
    await controller.start();
    expect(controller.getState()).toMatchObject({ status: 'ready', roles: [role] });
  });

  it.each(['customer', 'rider', 'driver', 'restaurant', 'superuser'])(
    'refuses a %s account',
    async (role) => {
      const { controller } = testSession(fakeServer({ roles: [role] }));
      await controller.start();
      expect(controller.getState().status).toBe('no-access');
    },
  );

  it('refuses when the server says 403', async () => {
    const { controller, server } = testSession();
    server.override = () => apiError(403, 'FORBIDDEN');
    await controller.start();
    expect(controller.getState().status).toBe('no-access');
  });

  it.each([
    ['is missing', apiError(404, 'NOT_FOUND')],
    ['is broken', apiError(500, 'INTERNAL_ERROR')],
    ['answers something else', json(200, { id: 'x' })],
  ])('keeps the sign-in when /me %s', async (_name, reply) => {
    const { controller, server, store } = testSession();
    server.override = () => reply.clone();
    await controller.start();
    expect(controller.getState().status).toBe('unavailable');
    expect(store.read()).not.toBeNull();
  });

  it('signs out on the server and in the browser', async () => {
    const { controller, server, store } = testSession();
    await controller.start();
    await controller.signOut();
    const logout = server.calls.find((c) => c.path === '/auth/logout');
    expect(logout?.body).toBe('{"refreshToken":"refresh-1"}');
    expect(store.read()).toBeNull();
    expect(controller.getState().status).toBe('signed-out');
  });

  it('signs out in the browser even when the server cannot be told', async () => {
    const { controller, server, store } = testSession();
    server.override = (path) => {
      if (path === '/auth/logout') throw new TypeError('offline');
      return undefined;
    };
    await controller.signOut();
    expect(store.read()).toBeNull();
  });

  it('follows a sign-out or another account in another tab', async () => {
    const { controller, store } = testSession();
    await controller.start();
    store.write({ ...TOKENS, sessionId: 'session-2' });
    controller.syncWithStore();
    await expect
      .poll(controller.getState)
      .toMatchObject({ status: 'ready', sessionId: 'session-2' });
    store.clear();
    controller.syncWithStore();
    expect(controller.getState().status).toBe('signed-out');
  });

  it('keeps the tokens of a new sign-in', async () => {
    const { controller, store } = testSession(fakeServer(), { signedIn: false });
    await controller.signIn(TOKENS);
    expect(store.read()).toMatchObject(TOKENS);
    expect(controller.getState().status).toBe('ready');
  });
});

describe('role changes', () => {
  it('follows new roles without leaving the screen', async () => {
    const { controller, server } = testSession();
    await controller.start();
    const seen: string[] = [];
    controller.subscribe(() => seen.push(controller.getState().status));
    server.roles = ['finance', 'customer'];
    await controller.refreshRoles();
    expect(controller.getState()).toMatchObject({ roles: ['finance'] });
    expect(seen).toEqual(['ready']);
    await controller.refreshRoles();
    expect(seen).toEqual(['ready']);
  });

  it('closes the dashboard when the last staff role is removed', async () => {
    const { controller, server } = testSession();
    await controller.start();
    server.roles = [];
    await controller.refreshRoles();
    expect(controller.getState().status).toBe('no-access');
  });

  it('keeps what is shown when the server cannot be asked', async () => {
    const { controller, server } = testSession();
    await controller.start();
    server.override = () => apiError(500, 'INTERNAL_ERROR');
    await controller.refreshRoles();
    expect(controller.getState()).toMatchObject({ status: 'ready', roles: ['admin'] });
  });

  it('reads the roles again after the server refuses a request', async () => {
    const { controller, server, api } = testSession();
    await controller.start();
    server.roles = ['support'];
    server.override = (path) => (path === '/admin/staff' ? apiError(403, 'FORBIDDEN') : undefined);
    await expect(api.getAdminStaff()).rejects.toMatchObject({ status: 403 });
    await expect.poll(controller.getState).toMatchObject({ roles: ['support'] });
  });
});

describe('sign-out with an expired token', () => {
  it('names the newest refresh token, so that it is revoked', async () => {
    const { controller, server, store } = testSession();
    server.expireAccessToken();
    await controller.signOut();
    const sent = server.calls.filter((c) => c.path === '/auth/logout');
    expect(sent.map((c) => c.body)).toEqual([JSON.stringify({ refreshToken: server.refresh })]);
    expect(store.read()).toBeNull();
  });
});

describe('token storage', () => {
  it('treats damaged data as signed out', () => {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, '{oops');
    expect(new BrowserTokenStore(() => storage).read()).toBeNull();
  });

  it('keeps the sign-in in memory when the browser refuses to save', () => {
    const store = new BrowserTokenStore(() => {
      throw new Error('blocked');
    });
    store.write({ ...TOKENS, sessionId: 's' });
    expect(store.read()?.sessionId).toBe('s');
    store.clear();
    expect(store.read()).toBeNull();
  });
});

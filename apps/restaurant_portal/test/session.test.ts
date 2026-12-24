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

  it('lets a restaurant account in', async () => {
    const { controller } = testSession();
    await controller.start();
    expect(controller.getState().status).toBe('ready');
  });

  it.each(['customer', 'rider', 'driver', 'admin', 'ops', 'finance', 'support'])(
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
    await expect.poll(controller.getState).toEqual({ status: 'ready', sessionId: 'session-2' });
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

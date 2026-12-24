// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Protected } from '@/modules/shell/protected';
import { PortalShell } from '@/modules/shell/portal-shell';
import { SignInScreen } from '@/modules/shell/sign-in-screen';
import { NetworkError } from '@/shared/api/errors';
import { SessionProvider } from '@/shared/session/session-context';
import { STORAGE_KEY } from '@/shared/session/token-store';
import { AsyncView } from '@/shared/ui/async-view';
import { TextField } from '@/shared/ui/text-field';
import { fakeServer, testSession } from './support/fakes';

const router = { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() };
let pathname = '/';
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => pathname,
}));

beforeEach(() => {
  router.replace.mockReset();
  pathname = '/';
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

function open(children: React.ReactNode, session = testSession()) {
  render(<SessionProvider session={session}>{children}</SessionProvider>);
  return session;
}

const protectedPage = (
  <Protected>
    <PortalShell>Secret orders</PortalShell>
  </Protected>
);

describe('protected pages', () => {
  it('redirect to sign-in when signed out, showing nothing protected', async () => {
    open(protectedPage, testSession(fakeServer(), { signedIn: false }));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/sign-in'));
    expect(screen.queryByText('Secret orders')).toBeNull();
  });

  it('remember which page was asked for', async () => {
    pathname = '/menu';
    window.history.replaceState(null, '', '/menu?tab=2');
    open(protectedPage, testSession(fakeServer(), { signedIn: false }));
    await vi.waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith('/sign-in?next=%2Fmenu%3Ftab%3D2'),
    );
  });

  it('open for a restaurant account', async () => {
    open(protectedPage);
    expect(await screen.findByText('Secret orders')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('aria-current')).toBe('page');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('stay closed to a customer account, which can sign out', async () => {
    const session = open(protectedPage, testSession(fakeServer({ roles: ['customer'] })));
    expect(await screen.findByText('Not a restaurant account')).toBeTruthy();
    expect(screen.queryByText('Secret orders')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/sign-in'));
    expect(session.store.read()).toBeNull();
  });

  it('redirect when another tab signs out', async () => {
    const session = open(protectedPage);
    await screen.findByText('Secret orders');
    session.store.clear();
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY })));
    expect(screen.queryByText('Secret orders')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('warn when the browser goes offline', async () => {
    open(protectedPage);
    await screen.findByText('Secret orders');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByText(/You are offline/)).toBeTruthy();
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByText(/You are offline/)).toBeNull();
  });
});

describe('sign-in page', () => {
  it('says that the visitor is signed out', async () => {
    open(<SignInScreen />, testSession(fakeServer(), { signedIn: false }));
    expect(await screen.findByText(/You are signed out/)).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('sends a signed-in restaurant back, never to another site', async () => {
    window.history.replaceState(null, '', '/sign-in?next=//evil.example');
    open(<SignInScreen />);
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });
});

describe('shared components', () => {
  it('shows loading, then no connection, then the data after trying again', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValue('Menu');
    render(<AsyncView load={load}>{(data) => <p>{data}</p>}</AsyncView>);
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect(await screen.findByText('No connection')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Menu')).toBeTruthy();
  });

  it('ties an error to its field', () => {
    render(<TextField label="Phone" error="Required" />);
    const input = screen.getByLabelText('Phone');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = document.getElementById(input.getAttribute('aria-describedby')!);
    expect(described?.textContent).toBe('Required');
  });
});

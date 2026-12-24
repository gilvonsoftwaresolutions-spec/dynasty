// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardShell } from '@/modules/shell/dashboard-shell';
import { Protected } from '@/modules/shell/protected';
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

const as = (...roles: string[]) => testSession(fakeServer({ roles }));
const page = (
  <Protected>
    <DashboardShell>Secret figures</DashboardShell>
  </Protected>
);
const link = (name: string) => screen.queryByRole('link', { name });

describe('dashboard', () => {
  it('redirects to sign-in when signed out', async () => {
    open(page, testSession(fakeServer(), { signedIn: false }));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/sign-in'));
    expect(screen.queryByText('Secret figures')).toBeNull();
  });

  it('shows a finance account only its menu', async () => {
    open(page, as('finance'));
    await screen.findByText('Secret figures');
    expect(link('Ledger')).toBeTruthy();
    expect(link('Staff and roles')).toBeNull();
    expect(link('SOS')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Operations' })).toBeNull();
  });

  it('refuses a page typed into the address bar', async () => {
    pathname = '/staff';
    open(page, as('support'));
    expect(await screen.findByRole('heading', { name: 'No permission' })).toBeTruthy();
    expect(screen.queryByText('Secret figures')).toBeNull();
  });

  it('updates the menu and the page when the role changes', async () => {
    pathname = '/ledger';
    const session = open(page, as('finance'));
    await screen.findByText('Secret figures');
    session.server.roles = ['support'];
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByRole('heading', { name: 'No permission' })).toBeTruthy();
    expect(link('Ledger')).toBeNull();
    expect(link('Customers')).toBeTruthy();
  });

  it.each(['customer', 'rider', 'driver', 'restaurant'])('refuses a %s account', async (role) => {
    open(page, as(role));
    expect(await screen.findByText('Not a staff account')).toBeTruthy();
    expect(screen.queryByText('Secret figures')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('redirects when another tab signs out', async () => {
    const session = open(page);
    await screen.findByText('Secret figures');
    session.store.clear();
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEY })));
    expect(screen.queryByText('Secret figures')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('opens and closes the menu on a phone', async () => {
    open(page);
    const button = await screen.findByRole('button', { name: 'Menu' });
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(link('Customers')!);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('sign-in page', () => {
  it('sends signed-in staff back, never to another site', async () => {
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
      .mockResolvedValue('Figures');
    render(<AsyncView load={load}>{(data) => <p>{data}</p>}</AsyncView>);
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect(await screen.findByText('No connection')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Figures')).toBeTruthy();
  });

  it('ties an error to its field', () => {
    render(<TextField label="Email" error="Required" />);
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
  });
});

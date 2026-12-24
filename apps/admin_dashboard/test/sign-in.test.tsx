// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardShell } from '@/modules/shell/dashboard-shell';
import { Protected } from '@/modules/shell/protected';
import { SignInScreen } from '@/modules/shell/sign-in-screen';
import { SessionProvider } from '@/shared/session/session-context';
import { apiError, ENROLMENT, fakeServer, json, testSession } from './support/fakes';

const router = { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/ledger',
}));

beforeEach(() => {
  router.replace.mockReset();
  window.history.replaceState(null, '', '/sign-in');
});
afterEach(cleanup);

function open(server = fakeServer(), { signedIn = false, children = <SignInScreen /> } = {}) {
  const session = testSession(server, { signedIn });
  render(<SessionProvider session={session}>{children}</SessionProvider>);
  return session;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const bodies = (session: ReturnType<typeof testSession>, path: string) =>
  session.server.calls.filter((c) => c.path === path).map((c) => JSON.parse(c.body ?? 'null'));

async function givePassword(identifier = 'staff@example.com') {
  await screen.findByRole('heading', { name: 'Sign in' });
  type('Email or phone number', identifier);
  type('Password', 'correct horse');
  press('Sign in');
}

async function giveCode(code: string, label = 'Code') {
  await screen.findByLabelText(label);
  type(label, code);
  press('Confirm');
}

const APP_CODE = '6-digit code from the app';

describe('password step', () => {
  it('asks for the second code before letting a staff account in', async () => {
    const session = open(fakeServer({ secondFactor: 'verify' }));
    await givePassword();
    expect(await screen.findByRole('heading', { name: 'Security code' })).toBeTruthy();
    expect(bodies(session, '/auth/login')).toEqual([
      { email: 'staff@example.com', password: 'correct horse' },
    ]);
    expect(router.replace).not.toHaveBeenCalled();
    expect(session.controller.getState().status).toBe('second-factor');
  });

  it('sends a phone number as a phone number', async () => {
    const session = open(fakeServer({ secondFactor: 'verify' }));
    await givePassword('+254712345678');
    await screen.findByRole('heading', { name: 'Security code' });
    expect(bodies(session, '/auth/login')[0]).toMatchObject({ phone: '+254712345678' });
  });

  it('asks for what is missing, and sends nothing', async () => {
    const session = open();
    await screen.findByRole('heading', { name: 'Sign in' });
    press('Sign in');
    expect(screen.getByText('Enter your email or phone number')).toBeTruthy();
    expect(screen.getByText('Enter your password')).toBeTruthy();
    expect(session.server.calls).toHaveLength(0);
  });

  it('shows why the server refused', async () => {
    const server = fakeServer();
    server.override = () => apiError(401, 'NOT_SIGNED_IN', 'Wrong email, phone or password');
    const session = open(server);
    await givePassword();
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong email, phone or password');
    expect(session.store.read()).toBeNull();
  });

  it('sends one login for a double press', async () => {
    const session = open(fakeServer({ secondFactor: 'verify' }));
    await givePassword();
    press('Sign in');
    await screen.findByRole('heading', { name: 'Security code' });
    expect(session.server.count('/auth/login')).toBe(1);
  });

  it('sends a customer away from the sign-in page', async () => {
    open(fakeServer({ roles: ['customer'] }));
    await givePassword();
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });
});

describe('security code', () => {
  it('lets the account in only after a right code, then returns to the page asked for', async () => {
    window.history.replaceState(null, '', '/sign-in?next=%2Fledger');
    const session = open(fakeServer({ secondFactor: 'verify' }), { signedIn: true });
    await giveCode('000000');
    expect(await screen.findByText('Code is wrong or already used')).toBeTruthy();
    expect(session.controller.getState().status).toBe('second-factor');
    expect(router.replace).not.toHaveBeenCalled();

    await giveCode(' 123456 ');
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/ledger'));
    expect(bodies(session, '/auth/mfa/verify').at(-1)).toEqual({ code: '123456' });
    expect(session.server.count('/auth/mfa/enrol')).toBe(0);
  });

  it('shows a lock from the server', async () => {
    const server = fakeServer({ secondFactor: 'verify' });
    server.override = (path) =>
      path === '/auth/mfa/verify'
        ? apiError(409, 'INVALID_STATE', 'Too many wrong codes. Try again later')
        : undefined;
    open(server, { signedIn: true });
    await giveCode('123456');
    expect((await screen.findByRole('alert')).textContent).toContain('Too many wrong codes');
  });

  it('can be left by signing out', async () => {
    const session = open(fakeServer({ secondFactor: 'verify' }), { signedIn: true });
    await screen.findByRole('heading', { name: 'Security code' });
    press('Sign out');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(session.store.read()).toBeNull();
    expect(session.server.count('/auth/logout')).toBe(1);
  });

  it('lets this tab in when the code was given in another', async () => {
    const session = open(fakeServer({ secondFactor: 'verify' }), { signedIn: true });
    await screen.findByRole('heading', { name: 'Security code' });
    session.server.secondFactor = null;
    act(() => void window.dispatchEvent(new Event('focus')));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });
});

describe('first sign-in', () => {
  it('shows the QR code, key and recovery codes, and wants them saved', async () => {
    const session = open(fakeServer({ secondFactor: 'enrol' }), { signedIn: true });
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeTruthy();
    expect(screen.getByTestId('secret').textContent?.replaceAll(' ', '')).toBe(ENROLMENT.secret);
    for (const code of ENROLMENT.recoveryCodes) expect(screen.getByText(code)).toBeTruthy();

    await giveCode('123456', APP_CODE);
    expect(screen.getByText(/Save the recovery codes first/)).toBeTruthy();
    expect(session.server.count('/auth/mfa/verify')).toBe(0);

    fireEvent.click(screen.getByLabelText('I have saved the recovery codes'));
    press('Confirm');
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    // The secret and codes are not left in the browser.
    expect(JSON.stringify(session.storage.getItem('dm.admin.session'))).not.toContain(
      ENROLMENT.secret,
    );
  });

  it('asks for a code instead when it was set up elsewhere', async () => {
    const server = fakeServer({ secondFactor: 'enrol' });
    server.override = (path) => {
      if (path !== '/auth/mfa/enrol') return undefined;
      server.secondFactor = 'verify';
      return apiError(409, 'CONFLICT', 'Two-factor sign-in is already set up');
    };
    open(server, { signedIn: true });
    expect(await screen.findByRole('heading', { name: 'Security code' })).toBeTruthy();
  });

  it('can try again when the set-up could not be loaded', async () => {
    const server = fakeServer({ secondFactor: 'enrol' });
    server.override = (path) =>
      path === '/auth/mfa/enrol' ? json(200, { secret: 'only' }) : undefined;
    open(server, { signedIn: true });
    await screen.findByRole('button', { name: 'Try again' });
    server.override = undefined;
    press('Try again');
    expect(await screen.findByTestId('secret')).toBeTruthy();
  });
});

describe('no access without the second factor', () => {
  const page = (
    <Protected>
      <DashboardShell>Secret figures</DashboardShell>
    </Protected>
  );

  it.each(['enrol', 'verify'] as const)('keeps out a session that must %s', async (step) => {
    open(fakeServer({ secondFactor: step }), { signedIn: true, children: page });
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/sign-in?next=%2Fledger'));
    expect(screen.queryByText('Secret figures')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('closes the dashboard when the server starts asking for it again', async () => {
    const session = open(fakeServer({ roles: ['finance'] }), {
      signedIn: true,
      children: page,
    });
    await screen.findByText('Secret figures');
    session.server.secondFactor = 'enrol';
    act(() => void window.dispatchEvent(new Event('focus')));
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(screen.queryByText('Secret figures')).toBeNull();
  });
});

'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { signInPath } from '@/shared/router/routes';
import { useSession, useSessionState } from '@/shared/session/session-context';
import { FailureView, LoadingView, MessageView } from '@/shared/ui/status-views';
import { SignOutButton } from './sign-out-button';

/** Shows its content only to a staff account that has passed the second security code. */
export function Protected({ children }: Readonly<{ children: React.ReactNode }>) {
  const { controller } = useSession();
  const state = useSessionState();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // The sign-in page also asks for the second security code.
    if (state.status !== 'signed-out' && state.status !== 'second-factor') return;
    const { search, hash } = window.location;
    router.replace(signInPath(`${pathname}${search}${hash}`));
  }, [state.status, pathname, router]);

  switch (state.status) {
    case 'ready':
      // The key throws away everything on screen when another account signs in.
      return <div key={state.sessionId}>{children}</div>;
    case 'no-access':
      return (
        <main>
          <MessageView
            title="Not a staff account"
            message="This account cannot use the admin dashboard. Sign out to use another account."
          >
            <SignOutButton />
          </MessageView>
        </main>
      );
    case 'unavailable':
      return (
        <main>
          <FailureView error={state.error} onRetry={controller.start}>
            <SignOutButton />
          </FailureView>
        </main>
      );
    default:
      return (
        <main>
          <LoadingView />
        </main>
      );
  }
}

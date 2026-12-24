'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { signInPath } from '@/shared/router/routes';
import { useSession, useSessionState } from '@/shared/session/session-context';
import { FailureView, LoadingView, MessageView } from '@/shared/ui/status-views';
import { SignOutButton } from './sign-out-button';

/** Shows its content only to a signed-in restaurant account. */
export function Protected({ children }: Readonly<{ children: React.ReactNode }>) {
  const { controller } = useSession();
  const state = useSessionState();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.status !== 'signed-out') return;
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
            title="Not a restaurant account"
            message="This account cannot use the restaurant portal. Sign out to use another account."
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

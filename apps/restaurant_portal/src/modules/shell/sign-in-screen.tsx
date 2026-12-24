'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { routes, safeNext } from '@/shared/router/routes';
import { useSession, useSessionState } from '@/shared/session/session-context';
import { FailureView, LoadingView, MessageView } from '@/shared/ui/status-views';

/** Where signed-out visitors land. The sign-in form is task 271, which replaces the message. */
export function SignInScreen() {
  const { controller } = useSession();
  const state = useSessionState();
  const router = useRouter();

  useEffect(() => {
    if (state.status === 'ready') {
      router.replace(safeNext(new URLSearchParams(window.location.search).get('next')));
    } else if (state.status === 'no-access') {
      // The protected area explains why, and offers to sign out.
      router.replace(routes.home);
    }
  }, [state.status, router]);

  return (
    <main>
      {state.status === 'signed-out' ? (
        <MessageView
          title="Dynasty Metro for restaurants"
          message="You are signed out. Sign-in is not available yet."
        />
      ) : state.status === 'unavailable' ? (
        <FailureView error={state.error} onRetry={controller.start} />
      ) : (
        <LoadingView />
      )}
    </main>
  );
}

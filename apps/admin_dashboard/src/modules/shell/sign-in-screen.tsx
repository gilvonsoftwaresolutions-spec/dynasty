'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { EnrolStep } from '@/modules/auth/enrol-step';
import { SignInForm } from '@/modules/auth/sign-in-form';
import { VerifyStep } from '@/modules/auth/verify-step';
import { routes, safeNext } from '@/shared/router/routes';
import { useSession, useSessionState } from '@/shared/session/session-context';
import { OfflineBanner } from '@/shared/ui/offline-banner';
import { FailureView, LoadingView } from '@/shared/ui/status-views';
import { SignOutButton } from './sign-out-button';

/** Both steps of signing in: the password, then the second security code. */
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
    <>
      <header className="border-b-4 border-accent bg-surface px-4 py-3">
        <p className="font-bold text-brand">
          Dynasty Metro <span className="font-normal text-muted">admin</span>
        </p>
      </header>
      <OfflineBanner />
      <main>
        {state.status === 'signed-out' ? (
          <SignInForm />
        ) : state.status === 'second-factor' ? (
          // The key throws away what was typed and shown when the step or account changes.
          <div key={`${state.sessionId} ${state.step}`} className="flex flex-col items-center pb-8">
            <div className="w-full">{state.step === 'enrol' ? <EnrolStep /> : <VerifyStep />}</div>
            <SignOutButton />
          </div>
        ) : state.status === 'unavailable' ? (
          <FailureView error={state.error} onRetry={controller.start}>
            <SignOutButton />
          </FailureView>
        ) : (
          <LoadingView />
        )}
      </main>
    </>
  );
}

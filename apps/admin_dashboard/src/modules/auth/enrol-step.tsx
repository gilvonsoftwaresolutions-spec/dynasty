'use client';

import { useCallback, useEffect, useState } from 'react';
import { ServerError } from '@/shared/api/errors';
import { enrolmentFrom, type Enrolment } from '@/shared/session/mfa-shapes';
import { useSession } from '@/shared/session/session-context';
import { FailureView, LoadingView } from '@/shared/ui/status-views';
import { AuthCard } from './auth-card';
import { useCodeForm } from './code-form';
import { QrCode } from './qr-code';

/**
 * The first sign-in of a staff account: add it to an authenticator app. The secret and the
 * recovery codes are only held while this screen is open. The server gives the same ones again to
 * the same sign-in, so reloading the page loses nothing.
 */
export function EnrolStep() {
  const { api, controller } = useSession();
  const [loaded, setLoaded] = useState<{ enrolment: Enrolment } | { error: unknown } | null>(null);
  const [saved, setSaved] = useState(false);
  const [savedMissing, setSavedMissing] = useState(false);

  const load = useCallback(
    () =>
      api.postAuthMfaEnrol().then(
        (answer) => {
          const enrolment = enrolmentFrom(answer);
          setLoaded(enrolment ? { enrolment } : { error: new ServerError(200) });
        },
        (error: unknown) => {
          // Set up elsewhere in the meantime: the server now asks for a code instead.
          if (error instanceof ServerError && error.code === 'CONFLICT') {
            void controller.refreshRoles();
          }
          setLoaded({ error });
        },
      ),
    [api, controller],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const form = useCodeForm({
    beforeSending: () => {
      setSavedMissing(!saved);
      return saved;
    },
    // Another sign-in may have started its own set-up, which replaces this key.
    onRefused: () => void load(),
  });

  if (!loaded) return <LoadingView />;
  if ('error' in loaded) {
    return (
      <FailureView
        error={loaded.error}
        onRetry={() => {
          setLoaded(null);
          void load();
        }}
      />
    );
  }

  const { secret, otpauthUrl, recoveryCodes } = loaded.enrolment;
  return (
    <AuthCard
      title="Set up your security code"
      intro="Staff need a second code to sign in. Scan this with an authenticator app, such as Google Authenticator or Microsoft Authenticator."
      error={form.formError}
      onSubmit={form.submit}
    >
      <QrCode text={otpauthUrl} label="QR code for your authenticator app" />
      <p className="text-sm">
        Cannot scan it? Type this key into the app:{' '}
        <code data-testid="secret" className="block font-mono font-semibold">
          {secret.match(/.{1,4}/g)!.join(' ')}
        </code>
      </p>
      <section aria-labelledby="recovery" className="rounded-md border border-line bg-surface p-4">
        <h2 id="recovery" className="font-bold">
          Recovery codes
        </h2>
        <p className="mt-1 text-sm text-muted">
          Save these somewhere safe. Each one works once if you lose your phone. They are not shown
          again after you finish.
        </p>
        <ul className="mt-3 grid grid-cols-2 gap-1 font-mono text-sm">
          {recoveryCodes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
      </section>
      <div>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={saved}
            aria-describedby={savedMissing ? 'saved-error' : undefined}
            onChange={(event) => {
              setSaved(event.target.checked);
              setSavedMissing(false);
            }}
          />
          I have saved the recovery codes
        </label>
        {savedMissing && (
          <p id="saved-error" role="alert" className="text-sm text-danger">
            Save the recovery codes first, then tick the box.
          </p>
        )}
      </div>
      {form.field('6-digit code from the app', 'numeric')}
      {form.button}
    </AuthCard>
  );
}

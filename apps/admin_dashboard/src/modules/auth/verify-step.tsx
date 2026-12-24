'use client';

import { AuthCard } from './auth-card';
import { useCodeForm } from './code-form';

/** For staff who have set up the authenticator app. */
export function VerifyStep() {
  const form = useCodeForm();
  return (
    <AuthCard
      title="Security code"
      intro="Enter the 6-digit code from your authenticator app, or one of your recovery codes."
      error={form.formError}
      onSubmit={form.submit}
    >
      {form.field('Code', 'text')}
      {form.button}
    </AuthCard>
  );
}

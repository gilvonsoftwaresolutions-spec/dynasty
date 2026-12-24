'use client';

import { useState } from 'react';
import { ServerError } from '@/shared/api/errors';
import { tokensFrom } from '@/shared/session/auth-shapes';
import { useSession } from '@/shared/session/session-context';
import { Button } from '@/shared/ui/button';
import { PasswordField } from '@/shared/ui/password-field';
import { TextField } from '@/shared/ui/text-field';
import { AuthCard } from './auth-card';
import { identifierBody } from './form-text';
import { useServerForm } from './use-server-form';

export function SignInForm() {
  const { publicApi, controller } = useSession();
  const form = useServerForm();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  function submit() {
    const complete = form.filledIn({
      identifier: !identifier.trim() && 'Enter your email or phone number',
      password: !password && 'Enter your password', // secret-scan: allow (a message)
    });
    if (!complete) return;
    void form.send({ email: 'identifier', phone: 'identifier', password: 'password' }, async () => {
      const answer = await publicApi.postAuthLogin({
        body: { ...identifierBody(identifier), password },
      });
      const tokens = tokensFrom(answer);
      if (!tokens) throw new ServerError(200);
      // The session then asks the server what the account may do.
      await controller.signIn(tokens);
    });
  }

  return (
    <AuthCard
      title="Sign in"
      intro="Use your staff account."
      error={form.formError}
      onSubmit={submit}
    >
      <TextField
        label="Email or phone number"
        name="username"
        autoComplete="username"
        autoCapitalize="none"
        value={identifier}
        error={form.errors.identifier}
        onChange={(event) => {
          setIdentifier(event.target.value);
          form.clear('identifier');
        }}
      />
      <PasswordField
        label="Password"
        name="password"
        autoComplete="current-password"
        value={password}
        error={form.errors.password}
        onChange={(event) => {
          setPassword(event.target.value);
          form.clear('password');
        }}
      />
      <Button type="submit" busy={form.busy}>
        Sign in
      </Button>
    </AuthCard>
  );
}

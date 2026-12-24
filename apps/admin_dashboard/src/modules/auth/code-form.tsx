'use client';

import { useState } from 'react';
import { ServerError } from '@/shared/api/errors';
import { useSession } from '@/shared/session/session-context';
import { Button } from '@/shared/ui/button';
import { TextField } from '@/shared/ui/text-field';
import { useServerForm } from './use-server-form';

/**
 * Sends the second security code. `beforeSending` may stop it with a message, and `onRefused` is
 * told when the server says this cannot be done now (locked, or the set-up was replaced).
 */
export function useCodeForm(
  options: {
    beforeSending?: () => boolean;
    onRefused?: () => void;
  } = {},
) {
  const { api, controller } = useSession();
  const form = useServerForm();
  const [code, setCode] = useState('');

  function submit() {
    const complete = form.filledIn({ code: !code.trim() && 'Enter the code' });
    if (!complete || options.beforeSending?.() === false) return;
    void form.send({ code: 'code' }, async () => {
      try {
        await api.postAuthMfaVerify({ body: { code: code.trim() } });
      } catch (error) {
        if (error instanceof ServerError && error.code === 'INVALID_STATE') options.onRefused?.();
        throw error;
      }
      // Ask the server again. Only its answer lets the account in.
      await controller.start();
    });
  }

  const field = (label: string, inputMode: 'numeric' | 'text') => (
    <TextField
      label={label}
      name="code"
      inputMode={inputMode}
      autoComplete="one-time-code"
      autoCapitalize="characters"
      spellCheck={false}
      value={code}
      error={form.errors.code}
      onChange={(event) => {
        setCode(event.target.value);
        form.clear('code');
      }}
    />
  );

  const button = (
    <Button type="submit" busy={form.busy}>
      Confirm
    </Button>
  );

  return { submit, field, button, formError: form.formError };
}

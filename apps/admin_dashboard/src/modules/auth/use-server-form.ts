'use client';

import { useRef, useState } from 'react';
import { errorText, fieldErrors } from '@/shared/api/errors';
import { fieldMessage } from './form-text';

/** Sending a form and showing what was wrong with it. Inputs are known by their names. */
export function useServerForm() {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // Unlike `busy`, this changes at once, so a quick second press sends nothing.
  const sending = useRef(false);

  function clear(...inputs: string[]) {
    setFormError(null);
    setErrors((old) =>
      Object.fromEntries(Object.entries(old).filter(([name]) => !inputs.includes(name))),
    );
  }

  /** Shows what is left to fill in. True when nothing is. */
  function filledIn(missing: Record<string, string | false>): boolean {
    const found = Object.entries(missing).filter((e): e is [string, string] => e[1] !== false);
    setErrors(Object.fromEntries(found));
    setFormError(null);
    return found.length === 0;
  }

  /**
   * Runs `action` unless one is already running. True when it succeeded.
   * `inputs` says which input of this form shows each field of the server.
   */
  async function send(
    inputs: Record<string, string>,
    action: () => Promise<void>,
  ): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      await action();
      return true;
    } catch (error) {
      const shown: Record<string, string> = {};
      for (const [field, text] of Object.entries(fieldErrors(error))) {
        const input = inputs[field];
        if (input && text) shown[input] = fieldMessage(field, text);
      }
      if (Object.keys(shown).length > 0) setErrors(shown);
      else setFormError(errorText(error));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return { busy, errors, formError, clear, filledIn, send };
}

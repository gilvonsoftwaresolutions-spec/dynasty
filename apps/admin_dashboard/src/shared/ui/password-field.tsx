'use client';

import { useState, type ComponentProps } from 'react';
import { TextField } from './text-field';

/** A password input that can be shown while typing. */
export function PasswordField(props: Omit<ComponentProps<typeof TextField>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <TextField {...props} type={shown ? 'text' : 'password'} spellCheck={false} />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-brand"
          checked={shown}
          onChange={(event) => setShown(event.target.checked)}
        />
        Show password
      </label>
    </div>
  );
}

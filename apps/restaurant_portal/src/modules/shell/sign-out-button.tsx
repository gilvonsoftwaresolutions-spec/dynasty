'use client';

import { useState } from 'react';
import { useSession } from '@/shared/session/session-context';
import { Button } from '@/shared/ui/button';

export function SignOutButton() {
  const { controller } = useSession();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      busy={busy}
      onClick={() => {
        setBusy(true);
        void controller.signOut().finally(() => setBusy(false));
      }}
    >
      Sign out
    </Button>
  );
}

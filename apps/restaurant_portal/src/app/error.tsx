'use client';

import { FailureView } from '@/shared/ui/status-views';

export default function ErrorPage({ error, reset }: Readonly<{ error: Error; reset: () => void }>) {
  return (
    <main>
      <FailureView error={error} onRetry={reset} />
    </main>
  );
}

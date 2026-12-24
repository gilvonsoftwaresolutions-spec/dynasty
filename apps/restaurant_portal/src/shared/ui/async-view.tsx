'use client';

import { useCallback, useEffect, useState } from 'react';
import { FailureView, LoadingView } from './status-views';

type Result<T> = { data: T } | { error: unknown } | null;

/**
 * Loads something from the server and shows the loading, offline and error states. `load` must be
 * stable (wrap it in `useCallback`), because a new function loads again.
 */
export function AsyncView<T>({
  load,
  children,
}: Readonly<{ load: () => Promise<T>; children: (data: T) => React.ReactNode }>) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    load: () => Promise<T>;
    attempt: number;
    result: Result<T>;
  } | null>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let current = true;
    const done = (result: Result<T>) => {
      // An older answer must not replace a newer one.
      if (current) setLoaded({ load, attempt, result });
    };
    load().then(
      (data) => done({ data }),
      (error: unknown) => done({ error }),
    );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  const result = loaded?.load === load && loaded.attempt === attempt ? loaded.result : null;
  if (!result) return <LoadingView />;
  if ('error' in result) return <FailureView error={result.error} onRetry={retry} />;
  return <>{children(result.data)}</>;
}

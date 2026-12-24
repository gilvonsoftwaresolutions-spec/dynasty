import { errorText, MissingApiAddressError, NetworkError } from '../api/errors';
import { Button } from './button';

export function LoadingView({ label = 'Loading…' }: Readonly<{ label?: string }>) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 p-10 text-muted">
      <span
        aria-hidden="true"
        className="size-8 animate-spin rounded-full border-4 border-line border-t-brand motion-reduce:animate-none"
      />
      {label}
    </div>
  );
}

export function MessageView({
  title,
  message,
  children,
}: Readonly<{ title: string; message: string; children?: React.ReactNode }>) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-10 text-center">
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="text-muted">{message}</p>
      {children && <div className="mt-2 flex flex-wrap justify-center gap-3">{children}</div>}
    </div>
  );
}

/** Shows why something could not be loaded, with a way to try again. */
export function FailureView({
  error,
  onRetry,
  children,
}: Readonly<{ error: unknown; onRetry?: () => void; children?: React.ReactNode }>) {
  const notSetUp = error instanceof MissingApiAddressError;
  const title = notSetUp
    ? 'Not set up'
    : error instanceof NetworkError
      ? 'No connection'
      : 'Could not load';
  return (
    <div role="alert">
      <MessageView title={title} message={errorText(error)}>
        {onRetry && !notSetUp && <Button onClick={onRetry}>Try again</Button>}
        {children}
      </MessageView>
    </div>
  );
}

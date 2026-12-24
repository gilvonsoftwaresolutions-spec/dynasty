import { API_ERROR_CODES, type ApiErrorCode } from './generated/dynasty-api.g';

/** Every failure of an API call is one of the classes below. */
export class ApiException extends Error {}

export class MissingApiAddressError extends ApiException {
  override name = 'MissingApiAddressError';
  constructor() {
    super('The API address is not set');
  }
}

/** No answer: no internet, the server is unreachable, or it took too long. */
export class NetworkError extends ApiException {
  override name = 'NetworkError';
  constructor() {
    super('The server could not be reached');
  }
}

export class SessionExpiredError extends ApiException {
  override name = 'SessionExpiredError';
  constructor() {
    super('The sign-in has ended');
  }
}

/** The server answered with an error, or with something that could not be read. */
export class ServerError extends ApiException {
  override name = 'ServerError';
  constructor(
    readonly status: number,
    readonly code?: ApiErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
    readonly retryAfterSeconds?: number,
  ) {
    super(message ?? `The server answered with status ${status}`);
  }
}

export const isErrorCode = (value: unknown): value is ApiErrorCode =>
  (API_ERROR_CODES as readonly unknown[]).includes(value);

/** The server's messages per input field, from `details.fields` of a refused request. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ServerError)) return {};
  const fields = error.details?.['fields'];
  if (typeof fields !== 'object' || fields === null) return {};
  return Object.fromEntries(
    Object.entries(fields).filter((e): e is [string, string] => typeof e[1] === 'string'),
  );
}

/** A short text for the person using the website. */
export function errorText(error: unknown): string {
  if (error instanceof MissingApiAddressError) return 'This website is not set up yet.';
  if (error instanceof NetworkError) {
    return 'We could not reach Dynasty Metro. Check your internet connection and try again.';
  }
  if (error instanceof SessionExpiredError) return 'Your sign-in has ended. Sign in again.';
  if (error instanceof ServerError) {
    if (error.status === 429) return 'Too many tries. Wait a moment and try again.';
    // The server's own words are meant for the user, except when it broke.
    if (error.code && error.status < 500) return error.message;
  }
  return 'Something went wrong on our side. Try again.';
}

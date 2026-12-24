// Error codes named in the build guide, plus the four general ones approved for task 221
// (see docs/decisions/004-api-conventions.md).
export const ERROR_CODES = [
  'INVALID_STATE',
  'CONFLICT',
  'NOT_FOUND',
  'QUOTE_EXPIRED',
  'SERVICE_INACTIVE',
  'PRICING_NOT_CONFIGURED',
  'OUT_OF_SERVICE_AREA',
  'VALIDATION_FAILED',
  'NOT_SIGNED_IN',
  'FORBIDDEN',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

/** The JSON body of every error response. */
export interface ApiError {
  error: ApiErrorBody;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

/** Thrown by ports and domain code. The API turns it into an ApiError response. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'DomainError';
    this.code = code;
    if (details) this.details = details;
  }
}

export function toApiError(error: DomainError): ApiError {
  const body: ApiErrorBody = { code: error.code, message: error.message };
  if (error.details) body.details = error.details;
  return { error: body };
}

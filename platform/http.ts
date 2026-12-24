// Module 22 (task 221): every address starts with /api/v1 and every error has one shape.
import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
  type INestApplication,
} from '@nestjs/common';
import { API_PREFIX, DomainError, toApiError, type ApiError, type ErrorCode } from '@dm/contracts';
import type { Alerter } from './alerts.js';
import { currentRequestId } from './context.js';
import { requestLog } from './request-log.js';

const STATUS_OF_CODE: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  NOT_SIGNED_IN: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  CONFLICT: 409,
  QUOTE_EXPIRED: 409,
  SERVICE_INACTIVE: 409,
  PRICING_NOT_CONFIGURED: 409,
  OUT_OF_SERVICE_AREA: 422,
  INTERNAL_ERROR: 500,
};

/** For errors raised by NestJS or Express themselves. */
const CODE_OF_STATUS: Record<number, ErrorCode> = {
  401: 'NOT_SIGNED_IN',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'INVALID_STATE',
};

// Fixed texts: the library's own messages can repeat what the caller sent.
const MESSAGES: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'The request is not valid',
  NOT_SIGNED_IN: 'Please sign in',
  FORBIDDEN: 'You are not allowed to do this',
  NOT_FOUND: 'Not found',
  INVALID_STATE: 'This cannot be done right now',
  INTERNAL_ERROR: 'Something went wrong',
};

interface Reply {
  headersSent: boolean;
  status(code: number): { json(body: ApiError): void };
  end(): void;
}

/** The HTTP status carried by a NestJS exception or an Express body-parser error. */
function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  // Body-parser errors (broken JSON, body too large) are plain errors marked safe to expose.
  const { status, expose } = (error ?? {}) as { status?: unknown; expose?: unknown };
  return expose === true && typeof status === 'number' ? status : 500;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiError');

  constructor(private readonly alerter?: Alerter) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<Reply>();
    let status: number;
    let body: ApiError;

    if (error instanceof DomainError) {
      status = STATUS_OF_CODE[error.code];
      body = toApiError(error);
    } else {
      status = statusOf(error);
      if (status < 400 || status > 599) status = 500;
      const code =
        status >= 500 ? 'INTERNAL_ERROR' : (CODE_OF_STATUS[status] ?? 'VALIDATION_FAILED');
      // There is no separate code for this; the status and Retry-After say what happened.
      const message = status === 429 ? 'Too many requests. Try again later' : MESSAGES[code]!;
      body = { error: { code, message } };
    }

    if (status >= 500) {
      // Only the error's type and where it happened. Its message may hold personal data.
      const name = error instanceof Error ? error.name : typeof error;
      const frames =
        error instanceof Error
          ? error.stack
              ?.split('\n')
              .filter((line) => /^\s+at /.test(line))
              .join('\n')
          : undefined;
      this.logger.error(`Unhandled ${name}`, frames);
      void this.alerter?.send(`api-error:${name}`, 'A request failed with a server error', {
        error: name,
        requestId: currentRequestId(),
      });
    }

    if (reply.headersSent) reply.end();
    else reply.status(status).json(body);
  }
}

/** Express ignores letter case in addresses, so this does too. */
const UNDER_PREFIX = new RegExp(`^/${API_PREFIX}(?=$|[/?])`, 'i');

/** Call once on a new application, before it is initialised. */
export function applyApiConventions(app: INestApplication, alerter?: Alerter): void {
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestLog()); // First, so that every answer has a request id.
  // NestJS only answers "not found" below the prefix, so everything else is answered here.
  app.use((req: { url: string }, res: Reply, next: () => void) => {
    if (UNDER_PREFIX.test(req.url)) return next();
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  app.useGlobalFilters(new ApiExceptionFilter(alerter));
}

// Module 22 (task 223): gives each request an id and records how it ended.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { runWithRequestId } from './context.js';

export const REQUEST_ID_HEADER = 'x-request-id';

// Only a UUID is accepted from the caller, so the header cannot carry text or personal data.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Request {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  baseUrl?: string;
  route?: { path?: unknown };
}

interface Response {
  statusCode: number;
  writableFinished: boolean;
  setHeader(name: string, value: string): void;
  once(event: 'close', listener: () => void): void;
}

export function requestLog() {
  const logger = new Logger('Http');
  return (req: Request, res: Response, next: () => void): void => {
    const given = req.headers[REQUEST_ID_HEADER];
    const requestId = typeof given === 'string' && UUID.test(given) ? given : randomUUID();
    const started = performance.now();
    res.setHeader('X-Request-Id', requestId);
    res.once('close', () => {
      // The route pattern, never the real address: that may hold tokens or phone numbers.
      const route = typeof req.route?.path === 'string' ? req.route.path : '(no route)';
      runWithRequestId(requestId, () =>
        logger.log('Request finished', {
          method: req.method,
          route,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - started),
          ...(res.writableFinished ? {} : { aborted: true }),
        }),
      );
    });
    runWithRequestId(requestId, next);
  };
}

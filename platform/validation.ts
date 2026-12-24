// Module 22 (task 222): checks on everything a caller sends.
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type PipeTransform,
} from '@nestjs/common';
import { DomainError } from '@dm/contracts';
import type { Observable } from 'rxjs';
import type { z } from 'zod';

const MAX_DEPTH = 32;

const invalid = (fields: Record<string, string>) =>
  new DomainError('VALIDATION_FAILED', 'The request is not valid', { fields });

/** What no address accepts: the NUL character (PostgreSQL cannot store it) and endless nesting. */
export function checkInput(input: unknown): void {
  const waiting: [unknown, number][] = [[input, 0]];
  while (waiting.length) {
    const [value, depth] = waiting.pop()!;
    if (typeof value === 'string') {
      if (value.includes('\0')) {
        throw invalid({ request: 'contains characters that are not allowed' });
      }
    } else if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
      if (depth > MAX_DEPTH) throw invalid({ request: 'is nested too deeply' });
      for (const [name, item] of Object.entries(value)) {
        waiting.push([name, depth + 1], [item, depth + 1]);
      }
    }
  }
}

/** Runs on every address, after the permission checks. */
@Injectable()
export class InputCheckInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { params, query, body } = context
      .switchToHttp()
      .getRequest<{ params?: unknown; query?: unknown; body?: unknown }>();
    checkInput({ params, query, body });
    return next.handle();
  }
}

/**
 * Checks input against a zod schema: `@Body(new ZodPipe(z.strictObject({ ... }))) body`.
 * Use `strictObject`, so unknown fields are refused. Error texts never repeat what was sent.
 */
@Injectable()
export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const parsed = this.schema.safeParse(value);
    if (parsed.success) return parsed.data;
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const name = issue.path.map(String).join('.') || 'request';
      // The library's text for unknown fields repeats their names, so it is replaced.
      fields[name] ??=
        issue.code === 'unrecognized_keys' ? 'has fields that are not allowed' : issue.message;
    }
    throw invalid(fields);
  }
}

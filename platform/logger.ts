// Module 22 (task 223): one JSON line for each log entry, always masked.
import type { LoggerService } from '@nestjs/common';
import { currentRequestId } from './context.js';
import { mask, maskText } from './masking.js';

type Level = 'debug' | 'verbose' | 'info' | 'warn' | 'error' | 'fatal';

const STACK_LINE = /^\s+at /;
const frames = (stack: string) =>
  stack
    .split('\n')
    .filter((line) => STACK_LINE.test(line))
    .join('\n');

/**
 * Use NestJS's `Logger` as usual; this decides what is written. Keep the message a fixed text and
 * pass values as an object: `logger.log('Order saved', { orderId })`. Field names are how private
 * values are found, and a person's name inside a sentence cannot be detected.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly service: string,
    private readonly showErrorMessages = false,
    private readonly write: (line: string) => void = (line) => process.stdout.write(line),
  ) {}

  log(message: unknown, ...rest: unknown[]) {
    this.entry('info', message, rest);
  }
  error(message: unknown, ...rest: unknown[]) {
    this.entry('error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]) {
    this.entry('warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]) {
    this.entry('debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]) {
    this.entry('verbose', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]) {
    this.entry('fatal', message, rest);
  }

  private entry(level: Level, message: unknown, rest: unknown[]): void {
    const params = [...rest];
    // NestJS adds the name of the class (the context) as the last value.
    const last = params.at(-1);
    const context = typeof last === 'string' && !last.includes('\n') ? last : undefined;
    if (context !== undefined) params.pop();

    let stack: string | undefined;
    let error: string | undefined;
    const data: unknown[] = [];
    for (const value of [message, ...params]) {
      if (value instanceof Error) {
        error = value.name;
        if (this.showErrorMessages) error += `: ${value.message}`;
        stack = frames(value.stack ?? '');
      } else if (typeof value === 'string' && value.split('\n').some((l) => STACK_LINE.test(l))) {
        stack = frames(value);
      } else if (value !== message && value !== undefined) {
        data.push(value);
      }
    }

    const requestId = currentRequestId();
    const line = {
      time: new Date().toISOString(),
      level,
      service: this.service,
      context,
      requestId: requestId && maskText(requestId),
      message:
        typeof message === 'string'
          ? maskText(message)
          : message instanceof Error
            ? 'Error'
            : mask(message),
      error: error && maskText(error),
      data: data.length ? mask(data.length === 1 ? data[0] : data) : undefined,
      stack: stack && maskText(stack),
    };
    this.write(`${JSON.stringify(line)}\n`);
  }
}

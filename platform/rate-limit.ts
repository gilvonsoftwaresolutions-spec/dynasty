// Module 22 (task 222): how often one caller may use an address.
import { createHash } from 'node:crypto';
import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { RateLimitRule } from './config.js';
import { createRedis } from './queue.js';

export const RATE_COUNTER = Symbol('RATE_COUNTER');
export const RATE_LIMIT_SETTINGS = Symbol('RATE_LIMIT_SETTINGS');

export interface RateLimitSettings {
  /** For every address without its own limit. Not set: no limit. */
  default?: RateLimitRule;
  /** By "METHOD /api/v1/path", written as in the controller (`:id`, not a real id). */
  routes?: Readonly<Record<string, RateLimitRule | false>>;
}

export interface RateCounter {
  /** Counts one request. The count starts again `windowSeconds` after the first one. */
  hit(key: string, windowSeconds: number): Promise<{ count: number; resetSeconds: number }>;
  close?(): void;
}

// One script, so a counter can never be left without an expiry time.
const COUNT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('PTTL', KEYS[1]) }`;

/** Counts in Redis, so all copies of the API share one count. Connects on first use. */
export class RedisRateCounter implements RateCounter {
  private redis?: ReturnType<typeof createRedis>;

  constructor(
    private readonly url: string,
    private readonly prefix = 'rate:',
  ) {}

  async hit(key: string, windowSeconds: number) {
    this.redis ??= createRedis(this.url, { maxRetriesPerRequest: 1, commandTimeout: 1000 });
    const [count, ttlMs] = (await this.redis.eval(
      COUNT,
      1,
      this.prefix + key,
      windowSeconds * 1000,
    )) as [number, number];
    return { count, resetSeconds: Math.max(1, Math.ceil(ttlMs / 1000)) };
  }

  close(): void {
    this.redis?.disconnect();
  }
}

const inCode = new WeakMap<object, RateLimitRule | false>();

/**
 * The limit of one controller or method. `false` means no limit.
 * The RATE_LIMIT_ROUTES setting overrides it.
 */
export function RateLimit(rule: RateLimitRule | false) {
  return (target: object, _key?: string | symbol, descriptor?: PropertyDescriptor): void => {
    inCode.set((descriptor?.value as object | undefined) ?? target, rule);
  };
}

interface LimitedRequest {
  method: string;
  ip?: string;
  route: { path: string };
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly logger = new Logger('RateLimit');

  constructor(
    @Inject(RATE_COUNTER) private readonly counter: RateCounter,
    @Inject(RATE_LIMIT_SETTINGS) private readonly settings: RateLimitSettings,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<LimitedRequest>();
    // HEAD runs the GET handler, so it shares the GET limit.
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const route = `${method} ${request.route.path}`;
    const rule =
      this.settings.routes?.[route] ??
      inCode.get(context.getHandler()) ??
      inCode.get(context.getClass()) ??
      this.settings.default;
    if (!rule) return true;

    // Counted before sign-in is checked, so by network address. It is not stored as written.
    const address = request.ip ?? 'unknown';
    const who = createHash('sha256').update(address).digest('hex');
    let used: { count: number; resetSeconds: number };
    try {
      used = await this.counter.hit(`${route}:${who}`, rule.windowSeconds);
    } catch (error) {
      // Redis being down must not stop the whole service.
      this.logger.error(`Not limiting: counter unavailable (${(error as Error).name})`);
      return true;
    }
    if (used.count <= rule.limit) return true;

    http
      .getResponse<{ setHeader(n: string, v: string): void }>()
      .setHeader('Retry-After', String(used.resetSeconds));
    throw new HttpException('Too many requests', 429);
  }
}

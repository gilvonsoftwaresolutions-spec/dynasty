// Module 22 (task 222): switches rate limiting, input checks and repeat protection on.
import { Global, Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { createPool } from './database.js';
import { IDEMPOTENCY_STORE, PgIdempotencyStore, type RequestStore } from './idempotency.js';
import {
  RATE_COUNTER,
  RATE_LIMIT_SETTINGS,
  RateLimitGuard,
  RedisRateCounter,
  type RateCounter,
  type RateLimitSettings,
} from './rate-limit.js';
import { InputCheckInterceptor } from './validation.js';

export interface ProtectionOptions {
  databaseUrl: string;
  redisUrl: string;
  limits?: RateLimitSettings;
  /** Replacements for tests. */
  counter?: RateCounter;
  store?: RequestStore;
}

/** Import once in the application, then call `applyRequestProtection`. */
@Global()
@Module({})
export class ProtectionModule {
  static register(options: ProtectionOptions): DynamicModule {
    // Neither connects until it is first used.
    const pool = options.store ? undefined : createPool(options.databaseUrl);
    const store = options.store ?? new PgIdempotencyStore(pool!);
    const counter = options.counter ?? new RedisRateCounter(options.redisUrl);
    return {
      module: ProtectionModule,
      providers: [
        RateLimitGuard,
        { provide: RATE_LIMIT_SETTINGS, useValue: options.limits ?? {} },
        { provide: RATE_COUNTER, useValue: counter },
        { provide: IDEMPOTENCY_STORE, useValue: store },
        {
          provide: 'M22_PROTECTION_CLOSER',
          useValue: {
            onModuleDestroy: async () => {
              counter.close?.();
              await pool?.end();
            },
          },
        },
      ],
      exports: [IDEMPOTENCY_STORE],
    };
  }
}

/** Call after `applyApiConventions`, before the application is initialised. */
export function applyRequestProtection(app: INestApplication): void {
  app.useGlobalGuards(app.get(RateLimitGuard));
  app.useGlobalInterceptors(new InputCheckInterceptor());
}

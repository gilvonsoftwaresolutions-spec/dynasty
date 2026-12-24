// Module 22 (task 222): a repeated request does nothing extra and gets the first answer again.
import { createHash, scrypt } from 'node:crypto';
import {
  applyDecorators,
  createParamDecorator,
  Inject,
  Injectable,
  UseInterceptors,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { DomainError, type IdempotencyStore } from '@dm/contracts';
import { from, lastValueFrom, type Observable } from 'rxjs';
import type pg from 'pg';
import { inTransaction, type Transaction } from './database.js';

export const IDEMPOTENCY_STORE = Symbol('IDEMPOTENCY_STORE');
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const REPLAYED_HEADER = 'Idempotent-Replayed';

/** The same time the contract's in-memory fake keeps a key. */
const KEEP_SECONDS = 24 * 60 * 60;
/** How long a repeat waits for the first attempt before it is told to try later. */
const WAIT_MS = 10_000;
const LOCK_NOT_AVAILABLE = '55P03';

/**
 * The key and the result are saved in one transaction. A repeat that arrives meanwhile waits for
 * it, and a failed or interrupted attempt leaves no key behind. Writes made through the `tx` given
 * to `operation` are saved together with the key, so they can never happen twice.
 *
 * Give it its own pool: a connection is held while `operation` runs.
 * Results are stored as JSON, and are returned as JSON reads them back.
 */
export class PgIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly pool: pg.Pool,
    private readonly options: { ttlSeconds?: number; waitMs?: number } = {},
  ) {}

  async execute<T>(
    scope: string,
    key: string,
    operation: (tx: Transaction) => Promise<T>,
    fingerprint?: string,
  ): Promise<{ result: T; replayed: boolean }> {
    if (!key.trim()) throw new RangeError('The idempotency key is empty');
    const { ttlSeconds = KEEP_SECONDS, waitMs = WAIT_MS } = this.options;

    return inTransaction(this.pool, async (tx) => {
      await tx.query(`SELECT set_config('lock_timeout', $1, true)`, [`${waitMs}ms`]);
      // Takes the key if it is new or expired. Waits if another transaction is just taking it.
      const claimed = await tx
        .query(
          `INSERT INTO idempotency_keys AS k (scope, key, request_hash, expires_at)
           VALUES ($1, $2, $3, now() + make_interval(secs => $4))
           ON CONFLICT (scope, key) DO UPDATE
             SET request_hash = EXCLUDED.request_hash, response = NULL,
                 created_at = now(), expires_at = EXCLUDED.expires_at
             WHERE k.expires_at <= now()
           RETURNING key`,
          [scope, key, fingerprint ?? null, ttlSeconds],
        )
        .catch((error: unknown) => {
          if ((error as { code?: unknown }).code !== LOCK_NOT_AVAILABLE) throw error;
          throw new DomainError('INVALID_STATE', 'This request is still being processed');
        });
      await tx.query('SET LOCAL lock_timeout TO DEFAULT');

      if (claimed.rows.length === 0) {
        const { rows } = await tx.query(
          `SELECT request_hash, response::text AS response FROM idempotency_keys
           WHERE scope = $1 AND key = $2`,
          [scope, key],
        );
        const first = rows[0]!;
        if (fingerprint !== undefined && first['request_hash'] !== fingerprint) {
          throw new DomainError(
            'CONFLICT',
            'This Idempotency-Key was already used for a different request',
          );
        }
        return { result: fromJson(first['response']) as T, replayed: true };
      }

      const text = JSON.stringify(await operation(tx)) ?? null;
      await tx.query(
        'UPDATE idempotency_keys SET response = $3::json WHERE scope = $1 AND key = $2',
        [scope, key, text],
      );
      return { result: fromJson(text) as T, replayed: false };
    });
  }
}

const fromJson = (text: unknown): unknown =>
  typeof text === 'string' ? JSON.parse(text) : undefined;

/** The same data gives the same text, whatever order the fields were sent in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value !== 'object' || value === null) return JSON.stringify(value) ?? 'null';
  const data = value as Record<string, unknown>;
  const fields = Object.keys(data)
    .sort()
    .map((name) => `${JSON.stringify(name)}:${canonical(data[name])}`);
  return `{${fields.join(',')}}`;
}

interface IdempotentRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  route: { path: string };
  params?: unknown;
  query?: unknown;
  body?: unknown;
  /** An uploaded file, set by the upload interceptor when it runs first. */
  file?: { buffer: Buffer; mimetype: string };
  /** Set by a sign-in guard, which runs before this. */
  caller?: { userId: string };
  idempotencyTx?: Transaction;
}

/**
 * The shared Idempotency port, which may also hand the operation its transaction. The database
 * store does; the in-memory fake does not.
 */
export interface RequestStore {
  execute<T>(
    scope: string,
    key: string,
    operation: (tx?: Transaction) => Promise<T>,
    fingerprint?: string,
  ): Promise<{ result: T; replayed: boolean }>;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(IDEMPOTENCY_STORE) private readonly store: RequestStore) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<IdempotentRequest>();
    const key = request.headers[IDEMPOTENCY_KEY_HEADER];
    if (typeof key !== 'string' || !/^[\x21-\x7e]{1,200}$/.test(key)) {
      throw new DomainError('VALIDATION_FAILED', 'The request is not valid', {
        fields: { 'Idempotency-Key': 'send this header: 1 to 200 characters without spaces' },
      });
    }
    return from(this.once(context, next, request, key));
  }

  private async once(
    context: ExecutionContext,
    next: CallHandler,
    request: IdempotentRequest,
    key: string,
  ): Promise<unknown> {
    const caller = request.caller?.userId ?? 'anonymous';
    const scope = `${request.method} ${request.route.path} ${caller}`;
    const { params, query, body, file } = request;
    // An upload is part of what was asked: its type and bytes, not the name of the file.
    const upload = file && {
      type: file.mimetype,
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
    };
    const fingerprint = await this.fingerprint(
      canonical({ params, query, body, ...(upload && { upload }) }),
      JSON.stringify([scope, key]),
    );

    const { result, replayed } = await this.store.execute(
      scope,
      key,
      (tx) => {
        if (tx) request.idempotencyTx = tx;
        return lastValueFrom(next.handle(), { defaultValue: undefined });
      },
      fingerprint,
    );
    if (replayed) {
      const response = context
        .switchToHttp()
        .getResponse<{ setHeader(n: string, v: string): void }>();
      response.setHeader(REPLAYED_HEADER, 'true');
    }
    return result;
  }

  protected async fingerprint(asked: string, _salt: string): Promise<string> {
    return createHash('sha256').update(asked).digest('hex');
  }
}

/** As costly as hashing a password, so a stored fingerprint is no shortcut to guessing one. */
const SLOW = { N: 2 ** 16, r: 8, p: 2 };

@Injectable()
class SlowIdempotencyInterceptor extends IdempotencyInterceptor {
  protected override fingerprint(asked: string, salt: string): Promise<string> {
    const options = { ...SLOW, maxmem: 256 * SLOW.N * SLOW.r };
    return new Promise((resolve, reject) =>
      scrypt(asked, salt, 32, options, (error, hash) =>
        error ? reject(error) : resolve(hash.toString('hex')),
      ),
    );
  }
}

/**
 * Put on every address that creates something. The caller sends an `Idempotency-Key` header, a new
 * one for each thing to create and the same one when retrying. Not for answers holding secrets,
 * such as sign-in tokens, because answers are stored. Set `slowFingerprint` when the request holds a
 * password. On an upload, put this above the upload interceptor, so that the file is read first.
 */
export const Idempotent = ({ slowFingerprint = false }: { slowFingerprint?: boolean } = {}) =>
  applyDecorators(
    UseInterceptors(slowFingerprint ? SlowIdempotencyInterceptor : IdempotencyInterceptor),
  );

/** The transaction that also saves the key. Save through it on an `@Idempotent()` address. */
export const IdempotencyTx = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<IdempotentRequest>().idempotencyTx,
);

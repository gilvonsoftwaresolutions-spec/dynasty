# 009: Rate limits, input checks and repeated requests (task 222)

Status: **proposed**. The team must choose the rate limits.

## Rate limits

Counted per network address and per address of the API, in Redis. No numbers are built in: until
they are set, **nothing is limited**.

```
RATE_LIMIT_DEFAULT=<requests>/<seconds>
RATE_LIMIT_ROUTES='{"PUT /api/v1/admin/notification-templates":"<requests>/<seconds>"}'
```

In code: `@RateLimit({ limit, windowSeconds })`, or `@RateLimit(false)` for none. A route in the
setting wins over the code, and the code wins over the default. Check the path's spelling: a path
that matches nothing limits nothing.

- Over the limit: status 429, `Retry-After` header, code `VALIDATION_FAILED` (rule in 004).
- If Redis cannot be reached, requests are allowed and an error is logged.
- Many phone users can share one network address, so keep shared limits generous.

## Input

Every request: no NUL characters, nesting at most 32 levels. NestJS already limits a JSON body to
100 kB. For a module's own fields use `ZodPipe` with `z.strictObject`.

## Repeated requests

On every address that creates something:

```ts
@Post()
@Idempotent()
create(@Body(new ZodPipe(schema)) body: Input, @IdempotencyTx() tx: Transaction) {
  return this.service.create(tx, body); // saved together with the key
}
```

- The caller sends `Idempotency-Key`. A repeat gets the first answer and `Idempotent-Replayed: true`.
- Same key with different content: 409 `CONFLICT` (task 46). A repeat that arrives while a slow
  first attempt is still running gets 409 `INVALID_STATE` after 10 seconds: retry with the same key.
- Used on `POST /requests`, `POST /files` and `POST /auth/register`. Register holds a password, so
  it uses `@Idempotent({ slowFingerprint: true })`, which stores a slow, salted fingerprint.
- Not used where a request creates no record, or the answer holds tokens (login, refresh).
  `tools/check-idempotency.test.mjs` lists these, and fails for a new `POST` or `PUT` that is in
  neither group.
- Failed attempts are not remembered. Keys last 24 hours. Deleting old rows is left to task 452.
- Saving through `tx` is safe even if the server stops midway. Saving through another connection
  leaves a short moment in which a crash allows a second run.
- Calls to outside services (M-Pesa, SMS) need their own repeat protection.

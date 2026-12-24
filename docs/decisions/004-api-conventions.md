# 004: API address, error and list format (task 221)

Status: **approved** for error codes and statuses. Page numbers are **proposed**: confirm.

## Addresses

Every HTTP address starts with `/api/v1`. A change that would break existing apps needs `/api/v2`.

## Errors

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "The request is not valid", "details": {} } }
```

`details` is optional. Apps should decide what to do from `code`, not from `message`.

| Code                                                                                  | HTTP status |
| ------------------------------------------------------------------------------------- | ----------- |
| `VALIDATION_FAILED`                                                                    | 400         |
| `NOT_SIGNED_IN`                                                                        | 401         |
| `FORBIDDEN`                                                                            | 403         |
| `NOT_FOUND`                                                                            | 404         |
| `CONFLICT` (email or phone already registered; reused Idempotency-Key)                 | 409         |
| `INVALID_STATE`, `QUOTE_EXPIRED`, `SERVICE_INACTIVE`, `PRICING_NOT_CONFIGURED`         | 409         |
| `OUT_OF_SERVICE_AREA`                                                                  | 422         |
| `INTERNAL_ERROR`                                                                       | 500         |

Other 4xx errors from the web server (for example 413, body too large) keep their status and use
`VALIDATION_FAILED`.

In module code, throw `DomainError`. Its `message` and `details` are sent to the caller, so never
put secrets or other people's data in them. The text of NestJS exceptions is replaced.

## Long lists

`?page=2&pageSize=20`. Defaults: page 1, size 20. Largest size: 100.

```json
{ "data": [], "page": { "page": 2, "pageSize": 20, "total": 57 } }
```

```ts
@Get()
list(@Query(new PageQueryPipe()) params: PageParams) {
  // SQL: LIMIT params.pageSize OFFSET params.offset, with a fixed ORDER BY
  return toPage(rows, total, params);
}
```

# @dm/contracts: the shared agreement (task 437)

Everything that more than one part of Dynasty Metro must agree on. It has no dependency on Node or a
browser, so the backend and both websites can import it. The Flutter apps use `openapi.json`.

| File or folder                | What it holds                                                          |
| ----------------------------- | ---------------------------------------------------------------------- |
| `openapi.json`                | API skeleton: every address, method and allowed roles from the guide   |
| `events.ts`                   | Event envelope and the catalogue of event names                        |
| `ports/`                      | Interfaces between modules and outside services (11 ports)             |
| `fakes/`                      | An in-memory fake for every port, for tests                            |
| `testing/`                    | One contract test per port, reusable on any implementation             |
| `errors.ts`                   | Error codes, `DomainError` and the JSON error body                     |
| `roles.ts`, `statuses.ts`     | Roles, service types and request statuses                              |

## Use it

```ts
import { InMemoryServiceGuard, DomainError, type ServiceGuard } from '@dm/contracts';
```

In a test of your own module, use the fakes instead of real services:

```ts
const guard = new InMemoryServiceGuard(['parcel', 'food']); // the ride service is off
await expect(guard.assertActive('ride')).rejects.toMatchObject({ code: 'SERVICE_INACTIVE' });
```

When you write a real adapter (for example the Daraja client), prove it behaves like the fake:

```ts
import { describeDarajaGatewayContract } from '@dm/contracts/testing';
describeDarajaGatewayContract('RealDarajaGateway', () => new RealDarajaGateway(sandboxConfig));
```

## Change it

- Add an event: add one line to `EVENT_CATALOGUE` in `events.ts`, with the task that publishes it.
- Add an error code: add it to `ERROR_CODES` and to the `ErrorBody.code` list in `openapi.json`. A test fails if they differ.
- Add an endpoint: add it to `openapi.json` with `x-roles`. Tests check roles, ids and `{parameters}`.
- Finish an endpoint: set `"x-implemented": true` on it. The API integration test then calls every built GET address and expects 200.
- Change a port: this affects every module that uses it. Get the module owners to agree first.

## Check it

```bash
pnpm --filter @dm/contracts test        # 54 tests: every fake passes its port's contract
pnpm --filter @dm/contracts typecheck   # also checks that no Node or browser type is needed
```

What is still open is listed in `docs/decisions/002-contracts-open-questions.md`.

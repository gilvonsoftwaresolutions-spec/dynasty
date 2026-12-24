# Dynasty Metro restaurant portal

## Run

```bash
cp .env.example .env.local    # NEXT_PUBLIC_API_URL
pnpm dev                      # http://localhost:3000
```

`NEXT_PUBLIC_API_URL` is put into the website when it is built. It must use HTTPS unless it points at
this computer. Without a usable address the website shows "Not set up".

## Check

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Against a real server: see the top of `test/staging.smoke.test.ts`.

## API client

`src/shared/api/generated/` is written from `packages/contracts/openapi.json`. Do not edit it. After
the contract changes, run `pnpm generate:api`. A test fails when the two differ.

## Layout

| Folder | Contents |
| --- | --- |
| `src/app/(portal)` | Signed-in pages. Everything here is protected |
| `src/app/sign-in` | Where signed-out visitors land (the form is task 271) |
| `src/modules/shell` | Frame, menu, access guard |
| `src/shared/api`, `session`, `router`, `config` | API calls, sign-in, addresses, settings |
| `src/shared/ui` | Button, text field, page header, loading, error, offline |

A new page goes in `src/app/(portal)`, its address in `src/shared/router/routes.ts` and its menu line
in `src/modules/shell/portal-shell.tsx`. A screen that loads something uses `AsyncView`.

## Assumed until the server defines them

`src/shared/session/auth-shapes.ts` holds what the contract leaves open. The customer app assumes the
same.

| Call | Assumed |
| --- | --- |
| `POST /auth/refresh` and `/auth/logout` send | `{"refreshToken": "..."}` |
| `/auth/refresh` receives | `{"accessToken": "...", "refreshToken": "..."}` |
| refusal to renew | status 400, 401 or 403 |
| `GET /me` receives | `{"roles": ["restaurant"]}` |

The tokens are kept in the browser's `localStorage`, so a restaurant stays signed in. Any script on
the page can read them: do not add third-party scripts to this website.

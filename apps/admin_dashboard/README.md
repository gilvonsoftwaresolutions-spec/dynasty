# Dynasty Metro admin dashboard

## Run

```bash
cp .env.example .env.local    # NEXT_PUBLIC_API_URL
pnpm dev                      # http://localhost:3001
```

`NEXT_PUBLIC_API_URL` is put into the website when it is built. It must use HTTPS unless it points at
this computer. Without a usable address the website shows "Not set up".

## Check

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Against a real server: see the top of `test/staging.smoke.test.ts`.

## Who sees what

The menu is in `src/modules/navigation/sections.ts`. Each section names the addresses it reads. The
roles allowed for those addresses come from `packages/contracts/openapi.json`, through the generated
client. After the contract changes, run `pnpm generate:api`. The server checks every request; the
menu only hides what would be refused.

To add a screen, add `src/app/(dashboard)/<slug>/page.tsx` for a section's slug. It replaces the
"not available yet" page and is already protected. A page that belongs to no section is refused.

## Signing in

1. `/sign-in` asks for email or phone and password.
2. A staff account then gives the second security code. The first time, it adds the account to an
   authenticator app (QR code or key) and saves its recovery codes.
3. Nothing else opens until the server accepts the code. Other accounts are refused.

The forms are in `src/modules/auth`.

This website has no "forgot password" page. An invited staff member chooses a password with the
code they are sent (`POST /auth/password/reset`).

## Bodies the contract does not describe

`src/shared/session/auth-shapes.ts` and `mfa-shapes.ts` hold them. They match the server code of
Module 01.

| Call                                         | Body                                                |
| -------------------------------------------- | --------------------------------------------------- |
| `POST /auth/login` receives                  | `{"accessToken": "...", "refreshToken": "..."}`     |
| `POST /auth/refresh` and `/auth/logout` send | `{"refreshToken": "..."}`                           |
| `GET /me` receives                           | `{"roles": ["finance"]}`                            |
| `GET /me` before the second code             | status 403, `details.secondFactor` `enrol`/`verify` |
| `POST /auth/mfa/enrol` receives              | `secret`, `otpauthUrl`, `recoveryCodes`             |
| `POST /auth/mfa/verify` sends                | `{"code": "123456"}`                                |

The tokens are kept in the browser's `localStorage`. Any script on the page can read them: do not add
third-party scripts to this website.

# Settings and secrets (task 217)

Passwords, keys and addresses are never written in the code. The API and the worker read them from
the environment when they start, and refuse to start if anything is missing or wrong.

## Where settings live

| Place                       | What goes there                                              |
| --------------------------- | ------------------------------------------------------------ |
| `.env` (your computer)      | Your local settings. Git ignores it. Never share or commit.  |
| `.env.example` (Git)        | Every setting name with a safe local example value.          |
| Staging and production host | The real values, in the host's secret or environment screen. |

Never put a real password or key in Git, in a chat, in a ticket or in a screenshot.

## The settings

| Setting             | Needed | What it is                                     | Example (local)                                                 |
| ------------------- | ------ | ---------------------------------------------- | --------------------------------------------------------------- |
| `APP_ENV`           | yes    | `development`, `test`, `staging`, `production` | `development`                                                   |
| `API_PORT`          | no     | Port of the API, 1 to 65535. Default 4000      | `4000`                                                          |
| `CORS_ORIGINS`      | no\*   | Website addresses allowed to call the API      | `http://localhost:3000,http://localhost:3001`                   |
| `DATABASE_URL`      | yes    | PostgreSQL address, with user and password     | `postgres://dynasty:dynasty_local@localhost:5432/dynasty_metro` |
| `REDIS_URL`         | yes    | Redis address (`redis://` or `rediss://`)      | `redis://localhost:6379`                                        |
| `ALERT_WEBHOOK_URL` | no     | https address that receives alerts (secret)    | empty                                                           |
| `API_HEALTH_URL`    | no     | Health address the worker watches              | `http://localhost:4000/api/v1/health`                           |
| `AUTH_TOKEN_SECRET` | no\* | Signs access tokens (at least 32 characters)   | empty                                                           |
| `MFA_SECRET_KEY`    | no\*   | Protects staff two-factor secrets (32 or more) | empty                                                           |
| `RATE_LIMIT_DEFAULT` | no    | Limit for every address, as requests/seconds   | empty (no limit)                                                |
| `RATE_LIMIT_ROUTES` | no     | Limits for single addresses (JSON), see 009    | empty                                                           |

\* Required in staging and production.

## Extra rules for staging and production

When `APP_ENV` is `staging` or `production`, start-up is refused if:

- `DATABASE_URL` or `REDIS_URL` points at this computer (`localhost`, `127.0.0.1`);
- the database password is missing or is the public local one (`dynasty_local`);
- `CORS_ORIGINS` is empty or has an address that does not start with `https://`;
- the API has no `AUTH_TOKEN_SECRET` or `MFA_SECRET_KEY`.

`development` and `test` allow local values.

## What you see when something is wrong

The error names the setting and the reason, never the value:

```text
Error: Missing or invalid settings: DATABASE_URL (needs a real password, not the local development one), REDIS_URL. See .env.example.
```

## Adding a new setting

1. Add it to the list in `platform/config.ts` (Module 22 code only).
2. Add it to `.env.example` with a safe example value. A test fails if the two lists differ.
3. Add a test in `platform/config.spec.ts` for a missing and for a wrong value.
4. Update the table above, and set the real value on staging and production before deploying.

## The secret check

`pnpm secrets` scans every file Git tracks, and every new file Git does not ignore. It refuses:
private keys, known key formats, `.env` files, passwords inside addresses, and long values after a
name such as `SECRET`, `TOKEN`, `PASSWORD` or `API_KEY`. It prints the file, line and kind of
problem, never the secret. It runs in `pnpm lint` and in CI, so a pull request with a secret cannot
be merged. For a harmless made-up value, end that line with `secret-scan: allow`.

## If a secret was committed or shared

Treat it as stolen. Replace it at its source (change the password, create a new key), then update
the real settings. Removing the line from Git is not enough, because the old value stays in the
history.

# 011: Email verification (task 2)

Status: **proposed**. The team must confirm the numbers below.

The user receives a code by email and types it in. There is no link, because no page or app
address to link to exists yet.

| Rule | Value |
| --- | --- |
| Code | 8 digits, stored only as a salted scrypt hash |
| Valid for | 30 minutes, once. A newer code replaces the older one |
| Wrong tries for one code | 5 |
| Emails to one account | one per 60 seconds, at most 5 per hour |
| `verify-request` per network address | 20 per hour (`RATE_LIMIT_ROUTES` overrides) |

The code, lifetime, tries and account limits are in
`modules/01-identity-access/domain/verification.ts`.

- Both addresses are public, because sign-in tokens arrive with task 5. The guide names no role.
- `verify-request` gives the same answer for unknown, confirmed, blocked and limited accounts.
- Registration does not send a code by itself. The app calls `verify-request` after registering.
- The email is sent without waiting and is not retried. The user can ask again.
- A task that changes `users.email` (task 11) must also clear `users.email_verified_at`.
- Without the `SMTP_*` and `EMAIL_FROM` settings the API starts, warns, and sends nothing.

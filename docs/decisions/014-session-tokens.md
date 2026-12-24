# 014: Access and refresh tokens (task 5)

Status: **proposed**. The team must confirm the numbers and rules below. The guide and the task
prompt give none, and the requirements document was not available.

| Address | Who | Body | Answer |
| --- | --- | --- | --- |
| `POST /auth/login` (task 1) | public | as before | `user`, `accessToken`, `refreshToken` |
| `POST /auth/refresh` | public | `refreshToken` | `accessToken`, `refreshToken` |
| `POST /auth/logout` | any signed-in user | `refreshToken`, may be left out | `loggedOut` |

Signed-in requests send `Authorization: Bearer <accessToken>`.

## Rules

- Access token: a signed token (JWT, HMAC-SHA256) that works for **15 minutes**.
- Refresh token: 256 random bits that work for **30 days**. Only a SHA-256 hash is saved. Each
  renewal starts the 30 days again, so there is no longest age for a session.
- A refresh token works once. Sending it again ends the whole session (its family). There is no
  grace time: an app that loses the answer to a renewal, or renews twice at once, must log in
  again. The websites and apps already renew one at a time.
- Each signed-in request also checks the database. So logout, a reused token, a password change or
  a blocked account take effect at once, not after 15 minutes. This answers the question left in 013.
- Logout ends the session of the access token. A second logout is answered 401.
- Until task 6, a caller's only role is the account type.
- A reused token is written to the server log with the user id. No event is sent:
  `session.revoked` belongs to task 9.

The numbers are in `modules/01-identity-access/domain/sessions.ts`.

## Setting up a server

The API needs `AUTH_TOKEN_SECRET` (at least 32 random characters) on staging and production, and
will not start without it. On a server set up before this task, run `server-setup.sh` once more, or
add the line by hand, **before** deploying. Changing the secret ends all access tokens; refresh
tokens keep working.

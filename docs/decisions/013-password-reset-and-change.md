# 013: Password reset and change (task 4)

Status: **proposed**. The team must confirm the rules below.

| Address | Who | Body |
| --- | --- | --- |
| `POST /auth/password/forgot` | public | `email` or `phone` |
| `POST /auth/password/reset` | public | the same `email` or `phone`, `code`, `password` |
| `POST /auth/password/change` | any signed-in user | `currentPassword`, `newPassword` |

- The reset code follows the rules of 011: 8 digits, 30 minutes, 5 wrong tries, one per 60 seconds
  and 5 per hour for one account (email and SMS counted together), 20 requests per hour per network
  address.
- `forgot` gives the same answer for unknown, blocked and limited accounts. Registration (task 1)
  still says when an email or phone is taken, so this protects the reset addresses only.
- An email or phone that was never confirmed can still be used to reset. Otherwise people who
  skipped confirming could not get back in.
- Reset revokes every session. Change revokes every session except the caller's.
- Both close any open reset code and send `user.password_changed` with only the `userId`.
- A new password must differ from the current one on `change`, so a repeated request does nothing.

## For task 5 (sign-in tokens)

`refresh_tokens` is created here (migration 0011) because this task has to revoke its rows.

- One `family_id` per sign-in, kept when a token is rotated. Store only a hash in `token_hash`.
- A token with `revoked_at` set must be refused.
- Supply the `CallerResolver` with `sessionId` = the caller's `family_id`. **Until then `change`
  answers 401 to everyone.** Without a `sessionId`, a change revokes every session.
- Sign-in and refresh must not issue a token for a password that was changed while they ran: lock
  the `users` row (`FOR UPDATE`) while checking and inserting.
- This task does not end access tokens already issued. Task 5 must decide whether they are checked
  against revoked sessions or simply expire.

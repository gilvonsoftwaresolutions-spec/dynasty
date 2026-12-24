# 018 Sessions and devices (task 9)

Status: built. Items marked PROPOSED need confirmation: the guide gives only the address names.

- A session is one family of refresh tokens. PROPOSED fields: `id`, `current`, `signedInAt`,
  `lastRenewedAt`, `expiresAt`. No device name or address is stored, so none is shown.
- `GET /me/sessions` is paged. It shows only the caller's live sessions.
- PROPOSED: `DELETE /me/sessions?sessionId=<id>` ends one; `?others=true` ends all but this one.
  The answer is `{ ended }`. Ending a finished session of your own answers `0`.
- PROPOSED: `PUT /me/devices` takes `{ token }`. The push provider is read from the token itself
  (Module 16). One session has one token; a token belongs to the last session that sent it.
- `session.revoked` (`userId`, `sessionId`) is sent for logout, for ending sessions here and when a
  used refresh token comes back. A password change or reset sends its own event instead.

## For Module 16

`createDeviceDirectory(databaseUrl)` from `@dm/m01-identity-access` gives:

- `tokensFor(userId)`: devices of live sessions of an active account. Ask just before sending.
- `forget(tokens)`: remove tokens the provider reported as `invalid token`.

A session that ends for any reason, including 30 days without renewal, stops getting push messages.
A push already handed to Apple or Google cannot be taken back.

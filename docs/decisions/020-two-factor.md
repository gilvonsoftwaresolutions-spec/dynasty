# 020 Two-factor sign-in for staff (task 8)

Status: built. Items marked PROPOSED need confirmation. The Functional Requirements document was not
available, so this follows the build guide only.

## The rule

- TOTP (RFC 6238: SHA-1, 6 digits, 30 seconds) is mandatory for `admin`, `ops`, `finance` and
  `support`. One period either side of now is accepted.
- A staff session without it may only call `POST /auth/mfa/enrol`, `POST /auth/mfa/verify` and
  `POST /auth/logout` (and the public addresses). All else is `403 FORBIDDEN` with
  `details.secondFactor` = `enrol` or `verify`.
- It is checked where every module asks who is calling (`createSignIn`).
- It is given once for each sign-in and stays through token renewals.

## Addresses

| Address | Body | Answer |
| --- | --- | --- |
| `POST /auth/mfa/enrol` | none | `secret`, `otpauthUrl`, `recoveryCodes` |
| `POST /auth/mfa/verify` | `{ code }` | `verified`, `recoveryCodesLeft` |

- Enrolment counts only after a correct code from the app, from the session that enrolled. Another
  session that enrols before that gets a new secret.
- Repeating a request creates nothing: the same session gets the same enrolment, and a session that
  has passed is told so without using a code.
- An app code and a recovery code each work once.

## Stored

`user_mfa` holds the secret encrypted (AES-256-GCM) and keyed hashes of the recovery codes, both
with keys made from `MFA_SECRET_KEY`. Without that key, or with another, no authenticator works.

## PROPOSED

- 10 recovery codes, shown at enrolment.
- 5 wrong codes lock verification for 15 minutes.

## Open questions

- There is no reset for someone who lost both the phone and the codes, or for replacing codes.
  Until one is decided, someone with database access removes that person's `user_mfa` row, after
  checking who is asking. They then enrol again.
- Whoever holds a staff password before its owner has enrolled can enrol their own app. The owner
  then gets `CONFLICT`.
- A verified session lasts as long as it is renewed (see 014).
- Lockouts and recovery code use are only written to the server log, as Module 21 has no audit
  interface yet.

## For task 287

After login, a staff account gets the 403 above from `GET /me`. Show the enrol or code screen then;
do not treat it as signed out.

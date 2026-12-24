# 017 Roles and permissions (task 6)

Status: built. Items marked PROPOSED need confirmation. The Functional Requirements document was not
available, so the matrix comes only from the roles the build guide names for each address (as kept in
`packages/contracts/openapi.json`).

## Matrix

- One permission for each address that names roles. Its code is the contract's `operationId`.
- PROPOSED meanings of the words that are not roles: `staff` = admin, ops, finance, support;
  `provider` = rider, driver; `owner` = customer, rider, driver; `any` = every signed-in user.
- Public addresses, outside callbacks and addresses with no role named have no permission.
  Under `/admin/`, an address with no permission is refused to everyone. This includes
  `POST /admin/exports`, for which the contract names no role (open question).
- The matrix changes only by a new migration, together with `domain/permissions.ts` and the contract.
  Tests fail if the three differ.
- The WebSocket address is not covered. The task that builds it must check permission itself.

## The check

- `PermissionGuard` is switched on for the whole API, so modules name nothing.
- It answers "may this role use this address?". Each module still checks who owns a record.
- Roles are read on every request. Nothing is kept between requests.

## Roles of an account

- `user_roles` is the only source of roles. `users.account_type` no longer gives any power.
- Self-registered accounts get their own role from a database trigger.
- Staff roles are given only by invitation or by the first-admin command.
- Rows are never deleted: removal fills `revoked_at` and `revoked_by`.

## Staff

- `POST /admin/staff` needs an `Idempotency-Key`. The invited person receives a password reset code.
- `PATCH /admin/staff` takes `{ userId, roles }` and replaces the roles. An empty list removes all.
- Suspending accounts is task 7. The second sign-in factor for staff is task 8.
- Nothing stops the last admin removing their own admin role (open question). The first-admin command
  can then make a new one, with an email or phone not already used.

First admin, on the server, after `pnpm build` and `pnpm db:migrate`:

    FIRST_ADMIN_EMAIL=... FIRST_ADMIN_PASSWORD=... \
      node --env-file=.env modules/01-identity-access/dist/presentation/first-admin.cli.js

## Audit

Every role change is saved with its history in `user_roles` and a `role.changed` event
(`userId`, `changedBy`, `before`, `after`) in the same transaction. The central audit log
(Module 21, task 215) does not exist yet. It should take these in, including events already in
`outbox_events`.

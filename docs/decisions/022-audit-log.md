# 022 Audit event capture and search (task 215)

Status: built. Items marked PROPOSED need confirmation: the Functional Requirements and Scope of
Development documents were not available.

## Two logs

- `audit_log`: who did what. Staff search it. `actor_id` is empty when the system did it or the
  source does not say.
- `activity_log`: what happened on one user's account, for task 13. An entry names nobody else.

Both are append-only, enforced by database triggers. Task 453 (retention) needs its own migration to
remove or anonymise old rows.

## How entries arrive

- The worker reads these events: `user.registered`, `user.email_verified`, `user.phone_verified`,
  `user.password_changed`, `role.changed`, `session.revoked`, `request.created`,
  `request.status_changed`. So entries appear a moment after the change, not with it.
- Migration `0018` copied the ones already in `outbox_events`. Start the new worker soon after it: an
  event handled by the old worker after the migration is not recorded.
- Any other module records inside its own transaction:

```ts
await recordAudit(tx, {
  actorId,
  action: 'thing.changed',
  entityType: 'thing',
  entityId,
  before,
  after,
});
```

`recordActivity` adds to a user's history. `createActivityReader` reads it.

## Secrets

`before`, `after` and `details` pass through the shared masking (task 223), which hides secrets and
also personal data (names, emails, phones, addresses, positions), plus codes, hashes and keys.
PROPOSED: personal data stays hidden, because the log cannot be edited later.

## Search

`GET /api/v1/admin/audit`, admin only, newest first, `page` and `pageSize`. PROPOSED filters, all
exact: `actorId`, `action`, `entityType`, `entityId`, `from`, `to` (times with an offset, both
included). The contract does not describe parameters or the answer yet.

## Not recorded yet

- Changes to notification templates: Module 16 is not allowed to call Module 21 (see 005).
- Sign-ins and failed sign-ins (`login_events`), second-factor lockouts and recovery code use
  (see 020). Module 01 can call `recordAudit` for these.
- Who ended a session: `session.revoked` does not say.
- Tasks built later must call `recordAudit` themselves. A new event is not picked up by itself.

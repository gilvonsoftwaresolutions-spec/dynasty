# 003 - Notification event catalogue (Task 155)

Status: **proposed**. The team must confirm it against the Functional Requirements.

## What was built

Module 16 (`modules/16-notifications`) now holds a typed table. For each of the
78 domain events in `packages/contracts` it says who is told (audience) and by
which channel (push, sms, email, in_app), or says "none" with a reason.

- `domain/types.ts` - the types and the lists of audiences and channels.
- `domain/catalogue.ts` - the table. Read-only (frozen).
- `application/lookup.ts` - `getNotificationRule`, `channelsFor`, `notifyingEvents`.
- `tests/catalogue.spec.ts` - fails if any event has no entry, or an entry has
  no audience, channel or reason.

## What is proven and what is a guess

The guide gives only four clear rules. They are marked with `guideBasis`:
`food.order_placed` (Task 75), `job.released` (Task 124), `dispatch.exhausted`
(Task 97), `refund.status_changed` (Task 130).

Every other entry, and the details of those four, is a **draft marked
`proposed: true`**. Nothing in the guide says who should be told. Please check
each one, then set `proposed` to `false` and lower the number in the test
"marks which entries still wait for the requirements".

## Not built here

- Sending messages (Tasks 156-162), the `notification_templates` table (schema
  task 452) and any endpoint. This task has no endpoints and handles no events,
  so permission and repeat-request checks do not apply.
- Bad input: the lookup refuses any name that is not a domain event (error
  `NOT_FOUND`), including names like `constructor`.

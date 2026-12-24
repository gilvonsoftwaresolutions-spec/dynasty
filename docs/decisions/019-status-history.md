# 019 Request status history (task 44)

Status: built.

`service_request_status_history` has one row for the creation of a request and one for every status
change: `request_id`, `version`, `from_status`, `to_status`, `changed_by`, `changed_at`.

- Database triggers write the row in the same transaction as the change. A change that cannot be
  recorded is not saved. A direct `UPDATE` of the status must also raise `version`, or it is refused.
- Append-only: updating, deleting or truncating it is refused. A database owner could still remove
  the triggers.
- `changed_by`: the customer for the creation; for a change, the user passed to
  `RequestStatusService.change`; empty for the system (expiry, payment).
- During a rolling release, a change made by the older code is recorded with an empty `changed_by`.
- Requests that existed before migration 0016 have no rows for their past.
- No address reads it: the guide gives this task none. A later task adds its own.

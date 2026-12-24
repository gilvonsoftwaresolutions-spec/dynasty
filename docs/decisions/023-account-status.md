# 023 Suspension, deactivation and soft delete (task 7)

Status: built. Items marked PROPOSED need confirmation: the guide gives only the address names,
and the Functional Requirements document was not available.

| Address | Who | Body | Answer |
| --- | --- | --- | --- |
| `POST /admin/users/{id}/suspend` | admin, ops | `{ reason }` | `{ user: { id, status } }` |
| `POST /admin/users/{id}/reactivate` | admin, ops | `{ reason }` | the same |
| `POST /me/deactivate` | any signed-in user | nothing | the same |

PROPOSED: `reason` is required, at most 500 characters.

| Status | suspend | reactivate | deactivate (own) | soft delete |
| --- | --- | --- | --- | --- |
| `active` | `suspended` | no change | `deactivated` | `deleted` |
| `suspended` | no change | `active` | refused | `deleted` |
| `deactivated` | `suspended` | `active` | no change | `deleted` |
| `deleted` | refused | refused | refused | no change |

"Refused" is `INVALID_STATE`. "No change" writes nothing and sends nothing.

- Every change ends all sessions at once. Login is refused with the same text as a wrong password.
- PROPOSED: a deactivated account can be switched on again only by admin or ops.
- Audit actions: `user.suspended`, `user.reactivated`, `user.deactivated`, `user.deleted`, saved in
  the same transaction. Emails and phone numbers typed into a reason are masked there.
- Events: `user.suspended` and `user.reactivated` (`userId`, `changedBy`). The catalogue has no
  event for deactivation. Ending a session also sends `session.revoked`.

## For task 15

`markAccountDeleted(tx, { userId, actorId })` from `@dm/m01-identity-access` sets `deleted` and
`users.deleted_at` in your transaction. It removes no personal data: the port that anonymises
login data is still to be built.

## Open questions

- Nothing stops ops from suspending an admin, or a staff member from suspending or deactivating
  themselves, including the last admin.

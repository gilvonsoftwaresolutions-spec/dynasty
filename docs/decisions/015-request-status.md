# 015: Request status state machine (task 43)

Status: **proposed**. The requirements document was not available, so the team must check the moves
below against it. They are in one place: `modules/06-service-requests/domain/status-machine.ts`
(and, on purpose, written out again in its test).

| From | May become |
| --- | --- |
| `pending_payment` | `confirmed`, `cancelled`, `expired` |
| `confirmed` | `assigned`, `cancelled`, `failed` |
| `assigned` | `in_progress`, `cancelled`, `failed` |
| `in_progress` | `completed`, `cancelled`, `failed` |
| `completed`, `cancelled`, `expired`, `failed` | nothing |

## For the modules that come next

- Change a status only with `RequestStatusService.change({ requestId, to, changedBy, tx })`.
  Pass `tx` to save it together with your own writes. Check who may ask before calling.
- Asking for the current status changes nothing. A move not in the table is `INVALID_STATE`.
  Losing to a change made at the same moment is `CONFLICT`.
- Each change raises `version` by one and sends `request.status_changed`; the five statuses with an
  event of their own send that too. Payload: `requestId`, `customerId`, `serviceType`, `amount`,
  `from`, `to`, `version`, `changedBy` (null for the system).
- Each change is kept in the status history (019).

## Payment and expiry (run by the worker)

- `payment.succeeded` must carry `{ "requestId": "..." }` (task 108). It confirms a request that is
  `pending_payment`. For a cancelled, expired or failed request it changes nothing and logs a
  warning: the money still has to be handled by Modules 12 and 13.
- A request expires once it is older than `payment_window_minutes` of its service (15 by default),
  counted from its creation. The worker looks every 30 seconds. A changed setting applies to open
  requests too.

## `POST /admin/requests/{id}/resolve` (ops)

Body: `{ "outcome": "cancelled" | "failed" }`. Not `completed`, which would skip proof of delivery
and create earnings. It does **not** open a refund; nothing does until Module 13 exists.
The user id is in the event and the server log.

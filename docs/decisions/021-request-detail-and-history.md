# 021 Request detail and history (task 45)

Status: built. Items marked PROPOSED need confirmation: the Functional Requirements document was
not available.

## Who sees what

| Role | Requests |
| --- | --- |
| customer | their own |
| rider, driver | those they serve |
| restaurant | those of their restaurant |
| admin | all |
| ops, finance, support | refused (the guide names no such role for these addresses) |

- A user with several of these roles sees all that any of them allows.
- A request the caller may not see answers `NOT_FOUND`, like one that does not exist.
- PROPOSED: `history[].changedBy` is sent to admins only. Everyone else gets `from`, `to`, `at`.
- PROPOSED: every allowed viewer gets the same request fields, including the amount.

## For the modules that come next

- **Who serves a request is not recorded yet.** Module 06 asks the `RequestParties` port. Until one
  is passed as `parties` to `ServiceRequestsModule.register` (through `createApp`), riders, drivers
  and restaurants see nothing.
- `providerId` and `restaurantId` of that port are the **user ids** of those who may sign in.
  `listRequestIds` was added to the port for `GET /requests`.
- `ServiceExtension.onRead` is not told who is looking, so what it returns reaches every viewer
  above. Modules 07, 08 and 09 must return only what all of them may see.

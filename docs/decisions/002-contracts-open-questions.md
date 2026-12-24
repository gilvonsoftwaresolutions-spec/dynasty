# 002: Shared contracts, and what is still open (task 437)

Status: **proposed**. The team still has to agree and sign.

The contracts package (`packages/contracts`) was built only from the build guide. The Functional
Requirements and Scope of Development were not available. Anything the guide does not say is marked
**PROPOSED** in the code, or left out, and is listed here.

## What came straight from the guide

| Part                | What was taken                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| API skeleton        | 256 operations (211 addresses) and 1 websocket from the "API addresses" lines, with their roles, plus the existing health check |
| Event catalogue     | 78 event names from the "Event to send" lines, with the task that publishes each                |
| Error codes         | The 6 the guide names: `INVALID_STATE`, `NOT_FOUND`, `QUOTE_EXPIRED`, `SERVICE_INACTIVE`, `PRICING_NOT_CONFIGURED`, `OUT_OF_SERVICE_AREA` |
| Roles               | `customer`, `rider`, `driver`, `restaurant`, `admin`, `ops`, `finance`, `support`               |
| Ports               | The 11 names. Exact guide wording used for `PromoValidator.reserve(promo_code, customer_id, request_id, amount)`, the 3 maps operations, the 7 Daraja calls and the create, read and cancel extension hooks |

## PROPOSED by me: the team must confirm or replace

1. **Event envelope** fields: `id`, `type`, `version`, `occurredAt`, `correlationId`, `payload`.
2. **Port method details** (field names and result shapes) for every port except those listed above.
3. **`RequestParties`**: the guide never explains it. The proposal is `get(requestId)` and `isParty(requestId, userId)`.
4. **`PromoValidator.apply`** (used by task 105) and the `{ discountAmount }` result.
5. **Idempotency**: a failed attempt is not remembered, and keys last 24 hours in the fake.
6. **`CRUD`** lines in the guide were expanded to list and create on the address, and read, update and delete on `/{id}`. Affected: `/admin/promos`, `/admin/service-areas`, `/me/emergency-contacts`, `/restaurants/me/categories`, `/restaurants/me/items`.
7. **Request statuses** are only the 8 the guide mentions: `pending_payment`, `confirmed`, `assigned`, `in_progress`, `completed`, `cancelled`, `expired`, `failed`.

## Missing from the guide: to fill in from the requirements

- The complete list of request statuses and the allowed moves between them (task 43).
- Statuses for payments, refunds, payouts and SOS.
- ~~Error codes for refused people and bad input, and the HTTP status of each code.~~ Decided in 004.
- The data inside each event, and each request and response body in the API.
- Which events each module listens to (the guide lists only events sent).
- 13 events whose publishing task names no module: `request.created`, `request.confirmed`, `request.cancelled`, `request.completed`, `request.expired`, `request.failed`, `request.status_changed`, `request.cancellation_accepted`, `refund.approved`, `refund.rejected`, `refund.status_changed`, `share.created`, `sos.created`.

## Unclear words in the guide's address lists

- `staff` on `POST /auth/mfa/verify`. Probably admin, ops, finance and support.
- `provider` on `GET /requests`, `GET /requests/{id}` and `GET /ratings`. Probably rider, driver and restaurant.
- `owner` on `POST /sos/{id}/locations`. Probably the person who raised the SOS.

They are kept as written in `openapi.json` until you decide.

## 18 addresses where the guide names no role

`POST /admin/exports`, `POST /auth/email/verify`, `POST /auth/email/verify-request`, `POST /auth/mfa/enrol`, `POST /auth/password/forgot`, `POST /auth/password/reset`, `POST /auth/phone/otp`, `POST /auth/phone/verify`, `POST /auth/refresh`, `POST /callbacks/pay/c2b/validation`, `POST /callbacks/pay/result/{kind}`, `POST /callbacks/pay/stk`, `POST /files`, `POST /me/emergency-contacts/{id}/verify`, `GET /ratings/aggregate`, `GET /tracking/{requestId}/eta`, `GET /tracking/{requestId}/latest`, `GET /tracking/{requestId}/route`.

Each is marked `x-roles-missing` in `openapi.json`. Decide for each: public, any signed-in user, or a role.
Three callbacks name an outside caller instead of a role (`x-external-callers`): the two Safaricom ones and the SOS SMS one.

## What only a person can do

1. Read the Functional Requirements and fill in the "missing" list above.
2. Decide the PROPOSED items and the unclear words, and the 18 missing roles.
3. Sign off (table below). Every module depends on these contracts, so the owner of each module should agree.
4. Later, when real adapters are built: create the Safaricom Daraja, SMS, FCM/APNs and maps accounts. Nothing needs them now, because the fakes stand in.
5. Generate and test the Dart client for the Flutter apps from `openapi.json` on a computer with Flutter.

## Sign-off

| Name | Module or role | Date | Agree / change needed |
| ---- | -------------- | ---- | --------------------- |
|      |                |      |                       |
|      |                |      |                       |
|      |                |      |                       |

import type { EventName } from '@dm/contracts';

// Task 156. The blanks a template may use, per event. Written in a template as {{orderNumber}}.
// PROPOSED: publishers have not defined their event payloads yet. Whoever builds sending
// (task 160 onwards) must supply a value for every blank listed here.

export type Variable =
  | 'recipientName'
  | 'orderNumber'
  | 'amount'
  | 'status'
  | 'reason'
  | 'roleName'
  | 'personName'
  | 'applicantName'
  | 'restaurantName'
  | 'vehiclePlate';

const ORDER: readonly Variable[] = ['orderNumber'];
const ORDER_MONEY: readonly Variable[] = ['orderNumber', 'amount'];
const MONEY: readonly Variable[] = ['amount'];

/** Blanks beyond `recipientName`, which every event has. */
const EXTRA: Partial<Record<EventName, readonly Variable[]>> = {
  'role.changed': ['roleName'],
  'provider.registered': ['applicantName'],
  'provider.documents_submitted': ['applicantName'],
  'vehicle.approved': ['vehiclePlate'],
  'provider.rejected': ['reason'],
  'restaurant.approved': ['restaurantName'],
  'restaurant.suspended': ['restaurantName'],
  'request.confirmed': ORDER,
  'request.cancelled': ORDER,
  'request.completed': ORDER,
  'request.expired': ORDER,
  'request.failed': ORDER,
  'request.cancellation_accepted': ORDER,
  'parcel.picked_up': ORDER,
  'delivery.proof_verified': ORDER,
  'food.order_placed': ORDER,
  'food.order_accepted': ORDER,
  'food.order_declined': ORDER,
  'food.ready_for_pickup': ORDER,
  'food.picked_up': ORDER,
  'ride.driver_arrived': ORDER,
  'ride.started': ORDER,
  'job.offered': ORDER,
  'job.offer_expired': ORDER,
  'job.accepted': ORDER,
  'job.released': ORDER,
  'dispatch.exhausted': ORDER,
  'payment.succeeded': ORDER_MONEY,
  'payment.failed': ORDER_MONEY,
  // A payment that matches nothing has no order number.
  'payment.exception_opened': MONEY,
  'payment.refund_requested': MONEY,
  'refund.requested': ORDER_MONEY,
  'refund.failed': ORDER_MONEY,
  'refund.status_changed': ['orderNumber', 'amount', 'status'],
  'sos.created': ['personName'],
  'sos.status_changed': ['status'],
  'sos.escalated': ['personName'],
  'sos.alert_failed': ['personName'],
  'earning.available': MONEY,
  'payout.created': MONEY,
  'payout.sent': MONEY,
  'payout.succeeded': MONEY,
  'payout.failed': MONEY,
  'rating.submitted': ORDER,
};

export function variablesFor(event: EventName): readonly Variable[] {
  return ['recipientName', ...(EXTRA[event] ?? [])];
}

import type { EventName } from '@dm/contracts';
import type {
  Audience,
  Channel,
  Delivery,
  NoneRule,
  NotificationRule,
  NotifyRule,
} from './types.js';

// Task 155. Maps every domain event in @dm/contracts to who is messaged and by which channel.
//
// EVERY ENTRY IS `proposed: true`. The build guide names the events and a few audiences (shown in
// `guideBasis`) but never names channels. The team must confirm each entry against the Functional
// Requirements, then set `proposed` to false. See docs/decisions/003-notification-catalogue.md.
//
// A new event added to @dm/contracts without an entry here fails to compile, and fails the test.

function to(audience: Audience, ...channels: [Channel, ...Channel[]]): Delivery {
  return Object.freeze({ audience, channels: Object.freeze(channels) });
}

function notify(deliveries: [Delivery, ...Delivery[]], guideBasis?: string): NotifyRule {
  const rule: NotifyRule = {
    kind: 'notify',
    deliveries: Object.freeze(deliveries) as NotifyRule['deliveries'],
    proposed: true,
  };
  if (guideBasis) rule.guideBasis = guideBasis;
  return Object.freeze(rule);
}

function none(reason: string): NoneRule {
  return Object.freeze({ kind: 'none', reason, proposed: true });
}

const COVERED_BY_REFUND_STATUS =
  'The customer is told through refund.status_changed (task 130), so this event adds no second message';
const INTERNAL = 'Internal signal; nobody needs a message';

export const NOTIFICATION_CATALOGUE = Object.freeze({
  // Accounts and sign-in (Module 01)
  'user.registered': notify([to('self', 'in_app', 'email')]),
  'user.email_verified': notify([to('self', 'in_app')]),
  'user.phone_verified': notify([to('self', 'in_app')]),
  'user.password_changed': notify([to('self', 'email', 'in_app')]),
  'role.changed': notify([to('self', 'email', 'in_app')]),
  'user.suspended': notify([to('self', 'email', 'in_app')]),
  'user.reactivated': notify([to('self', 'email', 'in_app')]),
  'session.revoked': none(
    'Routine sign-out or sign-out of other devices; security changes have their own events',
  ),
  'account.deletion_requested': notify([to('self', 'email', 'in_app')]),

  // Providers and restaurants (Modules 03 and 04)
  'provider.registered': notify([to('ops', 'in_app'), to('self', 'email', 'in_app')]),
  'provider.documents_submitted': notify([to('ops', 'in_app'), to('self', 'in_app')]),
  'vehicle.approved': notify([to('self', 'push', 'in_app')]),
  'provider.approved': notify([to('self', 'push', 'email', 'in_app')]),
  'provider.rejected': notify([to('self', 'email', 'in_app')]),
  'provider.suspended': notify([to('self', 'push', 'email', 'in_app')]),
  'provider.availability_changed': none('Frequent status change by the provider themselves'),
  'provider.capability_changed': none(INTERNAL),
  'restaurant.approved': notify([to('self', 'email', 'in_app')]),
  'restaurant.suspended': notify([to('self', 'email', 'in_app')]),
  'menu.changed': none(INTERNAL),

  // Services
  'service.activated': none('Staff change; customers are not messaged'),
  'service.deactivated': none('Staff change; customers are not messaged'),

  // Requests (Module 06)
  'request.created': none('The customer made it, and request.confirmed follows'),
  'request.confirmed': notify([to('customer', 'push', 'in_app')]),
  'request.cancelled': notify([
    to('customer', 'push', 'in_app'),
    to('provider', 'push', 'in_app'),
    to('restaurant', 'push', 'in_app'),
  ]),
  'request.completed': notify([to('customer', 'push', 'in_app'), to('provider', 'in_app')]),
  'request.expired': notify([to('customer', 'push', 'in_app')]),
  'request.failed': notify([to('customer', 'push', 'in_app'), to('ops', 'in_app')]),
  'request.status_changed': none('Generic signal; the specific request events send the messages'),
  'request.cancellation_accepted': notify([to('customer', 'push', 'in_app')]),

  // Parcel, food and ride
  'parcel.picked_up': notify([to('customer', 'push', 'in_app')]),
  'delivery.proof_verified': notify([to('customer', 'push', 'in_app')]),
  'food.order_placed': notify(
    [to('restaurant', 'push', 'in_app'), to('customer', 'in_app')],
    'Task 75: the restaurant website shows a new-order alert',
  ),
  'food.order_accepted': notify([to('customer', 'push', 'in_app')]),
  'food.order_declined': notify([to('customer', 'push', 'in_app')]),
  'food.ready_for_pickup': notify([to('provider', 'push', 'in_app'), to('customer', 'in_app')]),
  'food.picked_up': notify([to('customer', 'push', 'in_app')]),
  'ride.driver_arrived': notify([to('customer', 'push', 'in_app')]),
  'ride.started': notify([to('customer', 'push', 'in_app')]),

  // Dispatch (Module 10)
  'job.offered': notify([to('provider', 'push', 'in_app')]),
  'job.offer_expired': notify([to('provider', 'in_app')]),
  'job.accepted': notify([to('customer', 'push', 'in_app')]),
  'job.declined': none('The next provider is tried automatically; nobody needs a message'),
  'job.released': notify(
    [to('customer', 'push', 'in_app')],
    'Task 124: the customer is notified when a provider releases a job',
  ),
  'dispatch.exhausted': notify(
    [to('ops', 'push', 'in_app')],
    'Task 97: operations is notified once when nobody can be found',
  ),

  // Payments and refunds (Module 12)
  'payment.created': none(INTERNAL),
  'payment.succeeded': notify([to('customer', 'push', 'in_app', 'email')]),
  'payment.failed': notify([to('customer', 'push', 'in_app')]),
  'daraja.result_received': none('Technical callback from Safaricom'),
  'payment.exception_opened': notify([to('finance', 'in_app', 'email'), to('ops', 'in_app')]),
  'payment.refund_requested': notify([to('finance', 'in_app'), to('support', 'in_app')]),
  'refund.requested': notify([to('customer', 'in_app'), to('finance', 'in_app')]),
  'refund.approved': none(COVERED_BY_REFUND_STATUS),
  'refund.rejected': none(COVERED_BY_REFUND_STATUS),
  'refund.completed': none(COVERED_BY_REFUND_STATUS),
  'refund.failed': notify([to('finance', 'in_app', 'email')]),
  'refund.status_changed': notify(
    [to('customer', 'push', 'in_app', 'email')],
    'Task 130: tell people when a refund changes',
  ),

  // Tracking and safety (Modules 14 and 15)
  'location.updated': none('Live location stream; far too frequent for messages'),
  'tracking.started': none('The customer sees live tracking in the app'),
  'tracking.ended': none('The customer sees live tracking in the app'),
  'share.created': none('The person sharing sends the link themselves'),
  'sos.created': notify([
    to('ops', 'push', 'sms', 'in_app'),
    to('emergency_contacts', 'sms'),
    to('self', 'in_app'),
  ]),
  'sos.status_changed': notify([to('self', 'in_app')]),
  'sos.escalated': notify([to('ops', 'push', 'sms', 'in_app'), to('admin', 'push', 'in_app')]),
  'sos.alert_failed': notify([to('ops', 'push', 'sms', 'in_app')]),

  // Notifications about notifications would loop
  'notification.delivered': none('A message about a message would loop'),
  'notification.failed': none('A message about a message would loop'),

  // Earnings and payouts (Module 17)
  'earning.available': notify([to('self', 'push', 'in_app')]),
  'payout.created': notify([to('self', 'in_app')]),
  'payout.sent': notify([to('self', 'push', 'in_app')]),
  'payout.succeeded': notify([to('self', 'push', 'sms', 'in_app')]),
  'payout.failed': notify([to('self', 'push', 'in_app'), to('finance', 'in_app', 'email')]),
  'reconciliation.completed': notify([to('finance', 'in_app')]),

  // Promotions, referrals and ratings
  'referral.attributed': none('Only a qualified or rewarded referral matters to the person'),
  'referral.qualified': notify([to('self', 'in_app')]),
  'referral.rewarded': notify([to('self', 'push', 'in_app')]),
  'rating.submitted': notify([to('self', 'in_app')]),
  'rating.hidden': none('Moderation action by staff'),
} satisfies Record<EventName, NotificationRule>);

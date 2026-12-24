import type { EventName } from '@dm/contracts';
import { NOTIFICATION_CATALOGUE } from './catalogue.js';
import type { TemplateInput } from './template.js';
import type { Audience, NotificationRule } from './types.js';

// Task 156. The first wording of every message, in English. PROPOSED: the client must approve it.
// Migration db/migrations/0003 inserts exactly these rows, and a test compares the two. Never edit
// an applied migration: change wording with PUT /admin/notification-templates or a new migration.

/** [title, message] */
type Text = readonly [string, string];
type Texts = Partial<Record<EventName, Partial<Record<Audience, Text>>>>;

const cancelled: Text = ['Order cancelled', 'Order {{orderNumber}} has been cancelled.'];

const TEXTS: Texts = {
  'user.registered': {
    self: ['Welcome to Dynasty Metro', 'Your Dynasty Metro account has been created.'],
  },
  'user.email_verified': { self: ['Email confirmed', 'Your email address has been confirmed.'] },
  'user.phone_verified': { self: ['Phone confirmed', 'Your phone number has been confirmed.'] },
  'user.password_changed': {
    self: [
      'Password changed',
      'Your password was changed. If this was not you, contact support now.',
    ],
  },
  'role.changed': { self: ['Your role changed', 'Your account role is now {{roleName}}.'] },
  'user.suspended': {
    self: ['Account suspended', 'Your account has been suspended. Contact support for help.'],
  },
  'user.reactivated': { self: ['Account reactivated', 'Your account is active again.'] },
  'account.deletion_requested': {
    self: ['Account deletion requested', 'We received your request to delete your account.'],
  },
  'provider.registered': {
    ops: ['New provider registration', '{{applicantName}} has registered as a provider.'],
    self: ['Registration received', 'We received your provider registration.'],
  },
  'provider.documents_submitted': {
    ops: ['Documents to review', '{{applicantName}} has submitted documents for review.'],
    self: ['Documents received', 'We received your documents and will review them.'],
  },
  'vehicle.approved': {
    self: ['Vehicle approved', 'Your vehicle {{vehiclePlate}} has been approved.'],
  },
  'provider.approved': { self: ['Application approved', 'Your provider account is approved.'] },
  'provider.rejected': {
    self: ['Application not approved', 'Your application was not approved. Reason: {{reason}}'],
  },
  'provider.suspended': {
    self: [
      'Provider account suspended',
      'Your provider account has been suspended. Contact support for help.',
    ],
  },
  'restaurant.approved': {
    self: ['Restaurant approved', '{{restaurantName}} has been approved.'],
  },
  'restaurant.suspended': {
    self: ['Restaurant suspended', '{{restaurantName}} has been suspended. Contact support.'],
  },
  'request.confirmed': {
    customer: ['Order confirmed', 'Order {{orderNumber}} is confirmed.'],
  },
  'request.cancelled': { customer: cancelled, provider: cancelled, restaurant: cancelled },
  'request.completed': {
    customer: ['Order completed', 'Order {{orderNumber}} is complete. Thank you.'],
    provider: ['Job completed', 'Job for order {{orderNumber}} is complete.'],
  },
  'request.expired': { customer: ['Order expired', 'Order {{orderNumber}} has expired.'] },
  'request.failed': {
    customer: ['Order could not be completed', 'Order {{orderNumber}} could not be completed.'],
    ops: ['Order failed', 'Order {{orderNumber}} has failed and may need attention.'],
  },
  'request.cancellation_accepted': {
    customer: ['Cancellation accepted', 'Your cancellation of order {{orderNumber}} was accepted.'],
  },
  'parcel.picked_up': {
    customer: ['Parcel picked up', 'The parcel for order {{orderNumber}} has been picked up.'],
  },
  'delivery.proof_verified': {
    customer: ['Delivery confirmed', 'Delivery of order {{orderNumber}} has been confirmed.'],
  },
  'food.order_placed': {
    restaurant: ['New order', 'You have a new order: {{orderNumber}}.'],
    customer: ['Order sent', 'Order {{orderNumber}} has been sent to the restaurant.'],
  },
  'food.order_accepted': {
    customer: ['Order accepted', 'The restaurant accepted order {{orderNumber}}.'],
  },
  'food.order_declined': {
    customer: ['Order declined', 'The restaurant declined order {{orderNumber}}.'],
  },
  'food.ready_for_pickup': {
    provider: ['Food ready', 'Order {{orderNumber}} is ready to be picked up.'],
    customer: ['Food ready', 'The food for order {{orderNumber}} is ready.'],
  },
  'food.picked_up': {
    customer: ['Food on the way', 'The food for order {{orderNumber}} has been picked up.'],
  },
  'ride.driver_arrived': {
    customer: ['Your ride has arrived', 'Your driver or rider has arrived for {{orderNumber}}.'],
  },
  'ride.started': { customer: ['Ride started', 'Ride {{orderNumber}} has started.'] },
  'job.offered': { provider: ['New job offer', 'You have a job offer: {{orderNumber}}.'] },
  'job.offer_expired': {
    provider: ['Job offer expired', 'The offer for {{orderNumber}} has expired.'],
  },
  'job.accepted': {
    customer: ['Provider found', 'A provider accepted order {{orderNumber}}.'],
  },
  'job.released': {
    customer: ['Provider changed', 'The provider for order {{orderNumber}} can no longer take it.'],
  },
  'dispatch.exhausted': {
    ops: ['No provider found', 'No provider was found for order {{orderNumber}}.'],
  },
  'payment.succeeded': {
    customer: ['Payment received', 'We received {{amount}} for order {{orderNumber}}.'],
  },
  'payment.failed': {
    customer: ['Payment failed', 'Payment of {{amount}} for order {{orderNumber}} failed.'],
  },
  'payment.exception_opened': {
    finance: ['Payment needs review', 'A payment of {{amount}} needs review.'],
    ops: ['Payment problem', 'A payment of {{amount}} needs review by finance.'],
  },
  'payment.refund_requested': {
    finance: ['Refund to review', 'A refund of {{amount}} was requested for a payment.'],
    support: ['Refund requested', 'A refund of {{amount}} was requested for a payment.'],
  },
  'refund.requested': {
    customer: [
      'Refund requested',
      'A refund of {{amount}} for order {{orderNumber}} has been requested.',
    ],
    finance: ['Refund to review', 'Refund of {{amount}} for order {{orderNumber}} needs review.'],
  },
  'refund.failed': {
    finance: ['Refund failed', 'Refund of {{amount}} for order {{orderNumber}} failed.'],
  },
  'refund.status_changed': {
    customer: [
      'Refund update',
      'Your refund of {{amount}} for order {{orderNumber}} is now: {{status}}.',
    ],
  },
  'sos.created': {
    ops: ['SOS alert', '{{personName}} raised an SOS alert. Act now.'],
    emergency_contacts: [
      'SOS alert',
      '{{personName}} raised an SOS alert and listed you as an emergency contact. Please check on them.',
    ],
    self: ['SOS sent', 'Your SOS alert has been recorded.'],
  },
  'sos.status_changed': { self: ['SOS update', 'Your SOS alert is now: {{status}}.'] },
  'sos.escalated': {
    ops: ['SOS escalated', 'The SOS alert from {{personName}} has been escalated.'],
    admin: ['SOS escalated', 'The SOS alert from {{personName}} has been escalated.'],
  },
  'sos.alert_failed': {
    ops: ['SOS alert not delivered', 'An SOS alert from {{personName}} failed to send.'],
  },
  'earning.available': {
    self: ['Earnings available', 'You have {{amount}} in available earnings.'],
  },
  'payout.created': { self: ['Payout created', 'A payout of {{amount}} has been created.'] },
  'payout.sent': { self: ['Payout sent', 'Your payout of {{amount}} has been sent.'] },
  'payout.succeeded': { self: ['Payout complete', 'Your payout of {{amount}} is complete.'] },
  'payout.failed': {
    self: ['Payout failed', 'Your payout of {{amount}} failed.'],
    finance: ['Payout failed', 'A payout of {{amount}} failed and needs attention.'],
  },
  'reconciliation.completed': {
    finance: ['Reconciliation complete', 'A reconciliation run has completed.'],
  },
  'referral.qualified': { self: ['Referral qualified', 'One of your referrals has qualified.'] },
  'referral.rewarded': { self: ['Referral reward', 'You received a referral reward.'] },
  'rating.submitted': {
    self: ['New rating', 'A rating was submitted for order {{orderNumber}}.'],
  },
};

/** One template for every message in the catalogue: each event, audience and channel. */
function build(): readonly TemplateInput[] {
  const rows: TemplateInput[] = [];
  for (const [name, rule] of Object.entries(NOTIFICATION_CATALOGUE) as [
    EventName,
    NotificationRule,
  ][]) {
    if (rule.kind === 'none') continue;
    for (const { audience, channels } of rule.deliveries) {
      const text = TEXTS[name]?.[audience];
      if (!text) throw new Error(`No template text for ${name}, ${audience}`);
      const [title, message] = text;
      for (const channel of channels) {
        rows.push(
          Object.freeze({
            event: name,
            audience,
            channel,
            subject: channel === 'sms' ? null : title,
            body:
              channel === 'email'
                ? `Hello {{recipientName}},\n\n${message}\n\nDynasty Metro`
                : channel === 'sms'
                  ? `Dynasty Metro: ${message}`
                  : message,
          }),
        );
      }
    }
  }
  return Object.freeze(rows);
}

export const SEED_TEMPLATES = build();

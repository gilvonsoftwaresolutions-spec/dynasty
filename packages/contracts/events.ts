// Events: the agreement on what modules announce to each other.
// PROPOSED (not in the guide): the envelope fields below. The names in the catalogue ARE from the guide.

// GENERATED FROM THE BUILD GUIDE: every "Event to send" line. Do not invent names here.
// `module` is the module named in the publishing task, or null when the guide does not say.
// `tasks` are the guide tasks that publish the event.
export const EVENT_CATALOGUE = {
  'user.registered': { module: '01', tasks: [1] },
  'user.email_verified': { module: '01', tasks: [2] },
  'user.phone_verified': { module: '01', tasks: [3] },
  'user.password_changed': { module: '01', tasks: [4] },
  'role.changed': { module: '01', tasks: [6] },
  'user.suspended': { module: '01', tasks: [7] },
  'user.reactivated': { module: '01', tasks: [7] },
  'session.revoked': { module: '01', tasks: [9] },
  'account.deletion_requested': { module: '02', tasks: [15] },
  'provider.registered': { module: '03', tasks: [16, 17] },
  'provider.documents_submitted': { module: '03', tasks: [18] },
  'vehicle.approved': { module: '03', tasks: [19] },
  'provider.approved': { module: '03', tasks: [20] },
  'provider.rejected': { module: '03', tasks: [20] },
  'provider.suspended': { module: '03', tasks: [21] },
  'provider.availability_changed': { module: '03', tasks: [22] },
  'provider.capability_changed': { module: '03', tasks: [23] },
  'restaurant.approved': { module: '04', tasks: [25] },
  'restaurant.suspended': { module: '04', tasks: [25] },
  'menu.changed': { module: '04', tasks: [30, 31] },
  'service.activated': { module: '05', tasks: [35] },
  'service.deactivated': { module: '05', tasks: [35, 40] },
  'request.created': { module: null, tasks: [41] },
  'request.confirmed': { module: null, tasks: [43] },
  'request.cancelled': { module: null, tasks: [43] },
  'request.completed': { module: null, tasks: [43] },
  'request.expired': { module: null, tasks: [43] },
  'request.failed': { module: null, tasks: [43] },
  'request.status_changed': { module: null, tasks: [43] },
  'parcel.picked_up': { module: '07', tasks: [57] },
  'delivery.proof_verified': { module: '07', tasks: [58] },
  'food.order_placed': { module: '08', tasks: [70] },
  'food.order_accepted': { module: '08', tasks: [71] },
  'food.order_declined': { module: '08', tasks: [71] },
  'food.ready_for_pickup': { module: '08', tasks: [72] },
  'food.picked_up': { module: '08', tasks: [73] },
  'ride.driver_arrived': { module: '09', tasks: [82] },
  'ride.started': { module: '09', tasks: [84] },
  'job.offered': { module: '10', tasks: [92] },
  'job.offer_expired': { module: '10', tasks: [92] },
  'job.accepted': { module: '10', tasks: [93] },
  'job.declined': { module: '10', tasks: [93] },
  'job.released': { module: '10', tasks: [95] },
  'dispatch.exhausted': { module: '10', tasks: [97] },
  'payment.created': { module: '12', tasks: [108] },
  'payment.succeeded': { module: '12', tasks: [108, 111, 113, 114] },
  'payment.failed': { module: '12', tasks: [108, 111] },
  'daraja.result_received': { module: '12', tasks: [111] },
  'payment.exception_opened': { module: '12', tasks: [118] },
  'payment.refund_requested': { module: '12', tasks: [118] },
  'request.cancellation_accepted': { module: null, tasks: [123] },
  'refund.requested': { module: '13', tasks: [125] },
  'refund.approved': { module: null, tasks: [126, 128] },
  'refund.rejected': { module: null, tasks: [128] },
  'refund.completed': { module: '13', tasks: [129] },
  'refund.failed': { module: '13', tasks: [129] },
  'refund.status_changed': { module: null, tasks: [130] },
  'location.updated': { module: '14', tasks: [133] },
  'tracking.started': { module: '14', tasks: [134] },
  'tracking.ended': { module: '14', tasks: [134] },
  'share.created': { module: null, tasks: [142] },
  'sos.created': { module: null, tasks: [144] },
  'sos.status_changed': { module: '15', tasks: [147] },
  'sos.escalated': { module: '15', tasks: [148] },
  'sos.alert_failed': { module: '15', tasks: [150] },
  'notification.delivered': { module: '16', tasks: [162] },
  'notification.failed': { module: '16', tasks: [162] },
  'earning.available': { module: '17', tasks: [165] },
  'payout.created': { module: '17', tasks: [168] },
  'payout.sent': { module: '17', tasks: [169] },
  'payout.succeeded': { module: '17', tasks: [171, 173] },
  'payout.failed': { module: '17', tasks: [171] },
  'reconciliation.completed': { module: '17', tasks: [176] },
  'referral.attributed': { module: '18', tasks: [182] },
  'referral.qualified': { module: '18', tasks: [183] },
  'referral.rewarded': { module: '18', tasks: [184] },
  'rating.submitted': { module: '19', tasks: [186] },
  'rating.hidden': { module: '19', tasks: [191] },
} as const satisfies Record<string, { module: string | null; tasks: readonly number[] }>;

export type EventName = keyof typeof EVENT_CATALOGUE;

export const EVENT_NAMES = Object.keys(EVENT_CATALOGUE) as EventName[];

export function isEventName(value: unknown): value is EventName {
  return typeof value === 'string' && Object.hasOwn(EVENT_CATALOGUE, value);
}

/** Wraps every event. Payload shapes are added per event by the module that publishes it. */
export interface EventEnvelope<TPayload = Record<string, unknown>> {
  /** Unique per event. Consumers use it to ignore a repeated delivery. */
  id: string;
  type: EventName;
  /** Version of this event's payload. Starts at 1. */
  version: number;
  /** ISO 8601 time with offset, for example 2026-12-21T12:00:00+03:00. */
  occurredAt: string;
  /** Ties together everything caused by one request. */
  correlationId?: string;
  payload: TPayload;
}

export function createEnvelope<TPayload = Record<string, unknown>>(input: {
  id: string;
  type: EventName;
  occurredAt: string;
  payload: TPayload;
  version?: number;
  correlationId?: string;
}): EventEnvelope<TPayload> {
  const envelope: EventEnvelope<TPayload> = {
    id: input.id,
    type: input.type,
    version: input.version ?? 1,
    occurredAt: input.occurredAt,
    payload: input.payload,
  };
  if (input.correlationId) envelope.correlationId = input.correlationId;
  return envelope;
}

/** The four ways a message can reach someone. */
export const CHANNELS = ['push', 'sms', 'email', 'in_app'] as const;
export type Channel = (typeof CHANNELS)[number];

/**
 * Who a message is for. The audience is looked up from the event, so a rule is skipped when the
 * request has nobody in that position (for example `restaurant` on a parcel request).
 *
 * - self: the person the event is about (the account holder, the rated person, the earner)
 * - customer: the customer who made the request
 * - provider: the rider or driver working on the request
 * - restaurant: the restaurant that received the order
 * - emergency_contacts: the contacts the person saved for emergencies
 * - ops, admin, finance, support: staff roles
 */
export const AUDIENCES = [
  'self',
  'customer',
  'provider',
  'restaurant',
  'emergency_contacts',
  'ops',
  'admin',
  'finance',
  'support',
] as const;
export type Audience = (typeof AUDIENCES)[number];

export interface Delivery {
  audience: Audience;
  /** At least one channel. */
  channels: readonly [Channel, ...Channel[]];
}

/** An event that sends a message to one or more audiences. */
export interface NotifyRule {
  kind: 'notify';
  deliveries: readonly [Delivery, ...Delivery[]];
  /** True until the team has confirmed this entry against the Functional Requirements. */
  proposed: boolean;
  /** Where the build guide supports this entry, when it does. */
  guideBasis?: string;
}

/** An event that deliberately sends no message. The reason is required. */
export interface NoneRule {
  kind: 'none';
  reason: string;
  proposed: boolean;
}

export type NotificationRule = NotifyRule | NoneRule;

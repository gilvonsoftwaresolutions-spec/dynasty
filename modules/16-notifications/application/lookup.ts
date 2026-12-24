import { DomainError, isEventName, type EventName } from '@dm/contracts';
import { NOTIFICATION_CATALOGUE } from '../domain/catalogue.js';
import type { Audience, Channel, NotificationRule } from '../domain/types.js';

/**
 * Finds the rule for an event name. Rejects a name that is not a domain event
 * (NOT_FOUND), so a mistyped or invented name is never read as "no message".
 */
export function getNotificationRule(eventName: string): NotificationRule {
  if (!isEventName(eventName)) {
    throw new DomainError('NOT_FOUND', 'Unknown event name');
  }
  return NOTIFICATION_CATALOGUE[eventName];
}

/** The channels used for one audience on one event. Empty when the event sends no message to them. */
export function channelsFor(eventName: string, audience: Audience): readonly Channel[] {
  const rule = getNotificationRule(eventName);
  if (rule.kind === 'none') return [];
  return rule.deliveries.find((delivery) => delivery.audience === audience)?.channels ?? [];
}

/** Every event that sends at least one message. */
export function notifyingEvents(): EventName[] {
  return (Object.keys(NOTIFICATION_CATALOGUE) as EventName[]).filter(
    (name) => NOTIFICATION_CATALOGUE[name].kind === 'notify',
  );
}

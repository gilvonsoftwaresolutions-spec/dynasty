// What each announced event means for the logs. Only events that are sent today are listed: the
// payload of a later one is not known yet. Its module can call recordAudit instead.
// Migration 0018 does the same for events sent before the log existed.
import type { EventEnvelope, EventName } from '@dm/contracts';
import type { ActivityEntry, AuditEntry } from './entries.js';

export interface Recorded {
  audit: AuditEntry;
  activity?: ActivityEntry;
}

type Payload = Record<string, unknown>;
type Change = Pick<AuditEntry, 'actorId' | 'entityType' | 'entityId' | 'before' | 'after'> & {
  /** Set when the event belongs in a user's own history. */
  activity?: { userId: string; details?: object };
};

/** A missing id stops the event, which is then tried again and finally reported as failed. */
function id(payload: Payload, field: string): string {
  const value = payload[field];
  if (typeof value !== 'string' || !value) throw new Error(`The event has no ${field}`);
  return value;
}

const by = (payload: Payload) =>
  typeof payload['changedBy'] === 'string' ? payload['changedBy'] : null;

/** Something a user did to their own account. */
const ownAccount = (payload: Payload, after?: object): Change => {
  const userId = id(payload, 'userId');
  return {
    actorId: userId,
    entityType: 'user',
    entityId: userId,
    ...(after && { after }),
    activity: { userId },
  };
};

const MAPPINGS = {
  'user.registered': (p) => ownAccount(p, { accountType: p['accountType'] }),
  'user.email_verified': (p) => ownAccount(p),
  'user.phone_verified': (p) => ownAccount(p),
  'user.password_changed': (p) => ownAccount(p),
  'role.changed': (p) => ({
    actorId: by(p),
    entityType: 'user',
    entityId: id(p, 'userId'),
    before: { roles: p['before'] },
    after: { roles: p['after'] },
  }),
  // The event does not say whether the user or the system ended it, so no actor is claimed.
  'session.revoked': (p) => ({
    actorId: null,
    entityType: 'session',
    entityId: id(p, 'sessionId'),
    after: { userId: id(p, 'userId') },
  }),
  'request.created': (p) => ({
    actorId: id(p, 'customerId'),
    entityType: 'request',
    entityId: id(p, 'requestId'),
    after: { customerId: p['customerId'], serviceType: p['serviceType'], amount: p['amount'] },
    activity: { userId: id(p, 'customerId'), details: { serviceType: p['serviceType'] } },
  }),
  // Also covers confirmed, cancelled and the rest, which are sent together with this one.
  'request.status_changed': (p) => ({
    actorId: by(p),
    entityType: 'request',
    entityId: id(p, 'requestId'),
    before: { status: p['from'] },
    after: { status: p['to'] },
    activity: {
      userId: id(p, 'customerId'),
      details: { serviceType: p['serviceType'], from: p['from'], to: p['to'] },
    },
  }),
} satisfies Partial<Record<EventName, (payload: Payload) => Change>>;

export const RECORDED_EVENTS = Object.keys(MAPPINGS) as (keyof typeof MAPPINGS)[];

export function entriesFor(event: EventEnvelope): Recorded | undefined {
  if (!Object.hasOwn(MAPPINGS, event.type)) return undefined;
  const map: (payload: Payload) => Change = MAPPINGS[event.type as keyof typeof MAPPINGS];
  const { activity, ...change } = map(event.payload);
  const shared = { action: event.type, occurredAt: event.occurredAt, sourceId: event.id };
  return {
    audit: { ...shared, ...change, correlationId: event.correlationId ?? null },
    ...(activity && {
      activity: {
        ...shared,
        ...activity,
        entityType: change.entityType,
        entityId: change.entityId,
      },
    }),
  };
}

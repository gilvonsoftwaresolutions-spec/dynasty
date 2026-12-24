import { createEnvelope, type EventName } from '@dm/contracts';
import { describe, expect, it } from 'vitest';
import { entriesFor, RECORDED_EVENTS } from '../domain/event-mapping.js';

const event = (type: EventName, payload: Record<string, unknown>) =>
  createEnvelope({
    id: '11111111-1111-4111-8111-111111111111',
    type,
    occurredAt: '2026-12-24T09:00:00.000Z',
    payload,
  });

describe('events as log entries', () => {
  it('records who changed the roles, with the values before and after', () => {
    const made = entriesFor(
      event('role.changed', { userId: 'u', changedBy: 'a', before: [], after: ['ops'] }),
    );
    expect(made?.audit).toMatchObject({
      actorId: 'a',
      action: 'role.changed',
      entityType: 'user',
      entityId: 'u',
      before: { roles: [] },
      after: { roles: ['ops'] },
      sourceId: '11111111-1111-4111-8111-111111111111',
    });
    expect(made?.activity).toBeUndefined();
  });

  it('gives the customer a status change without naming who made it', () => {
    const made = entriesFor(
      event('request.status_changed', {
        requestId: 'r',
        customerId: 'c',
        serviceType: 'ride',
        from: 'pending',
        to: 'cancelled',
        changedBy: 'staff-id',
      }),
    );
    expect(made?.activity).toMatchObject({
      userId: 'c',
      details: { serviceType: 'ride', from: 'pending', to: 'cancelled' },
    });
    expect(JSON.stringify(made?.activity)).not.toContain('staff-id');
  });

  it('claims no actor when the event does not say', () => {
    const made = entriesFor(event('session.revoked', { userId: 'u', sessionId: 's' }));
    expect(made?.audit).toMatchObject({ actorId: null, entityType: 'session', entityId: 's' });
  });

  it('leaves other events alone, such as locations and repeats of a status change', () => {
    for (const type of ['location.updated', 'request.confirmed'] as const) {
      expect(RECORDED_EVENTS).not.toContain(type);
      expect(entriesFor(event(type, {}))).toBeUndefined();
    }
  });

  it('fails, so that it is tried again, when an id is missing', () => {
    expect(() => entriesFor(event('user.registered', {}))).toThrow('userId');
  });
});

import { DomainError, EVENT_NAMES } from '@dm/contracts';
import { describe, expect, it } from 'vitest';
import {
  AUDIENCES,
  CHANNELS,
  NOTIFICATION_CATALOGUE,
  channelsFor,
  getNotificationRule,
  notifyingEvents,
} from '../index.js';

describe('notification catalogue', () => {
  it('has an entry, a message or an explicit none, for every domain event', () => {
    const missing = EVENT_NAMES.filter((name) => !Object.hasOwn(NOTIFICATION_CATALOGUE, name));
    expect(missing, `Events with no notification entry: ${missing.join(', ')}`).toEqual([]);
  });

  it('has no entry for a name that is not a domain event', () => {
    const extra = Object.keys(NOTIFICATION_CATALOGUE).filter(
      (name) => !(EVENT_NAMES as string[]).includes(name),
    );
    expect(extra).toEqual([]);
  });

  it('gives every message rule real audiences and channels, each listed once', () => {
    for (const name of EVENT_NAMES) {
      const rule = getNotificationRule(name);
      if (rule.kind !== 'notify') continue;
      const audiences = rule.deliveries.map((d) => d.audience);
      expect(new Set(audiences).size, `${name}: an audience is listed twice`).toBe(
        audiences.length,
      );
      for (const delivery of rule.deliveries) {
        expect(AUDIENCES, `${name}: unknown audience`).toContain(delivery.audience);
        expect(delivery.channels.length, `${name}: no channel`).toBeGreaterThan(0);
        expect(new Set(delivery.channels).size, `${name}: a channel is listed twice`).toBe(
          delivery.channels.length,
        );
        for (const channel of delivery.channels)
          expect(CHANNELS, `${name}: unknown channel`).toContain(channel);
      }
    }
  });

  it('gives every none rule a reason', () => {
    for (const name of EVENT_NAMES) {
      const rule = getNotificationRule(name);
      if (rule.kind === 'none')
        expect(rule.reason.trim().length, `${name}: empty reason`).toBeGreaterThan(10);
    }
  });

  it('sends no message about messages, which would loop', () => {
    expect(getNotificationRule('notification.delivered').kind).toBe('none');
    expect(getNotificationRule('notification.failed').kind).toBe('none');
  });

  it('follows the audiences the build guide states', () => {
    expect(channelsFor('dispatch.exhausted', 'ops')).not.toHaveLength(0);
    expect(channelsFor('job.released', 'customer')).not.toHaveLength(0);
    expect(channelsFor('food.order_placed', 'restaurant')).toContain('push');
    expect(channelsFor('refund.status_changed', 'customer')).not.toHaveLength(0);
  });

  it('marks which entries still wait for the requirements', () => {
    const proposed = EVENT_NAMES.filter((name) => getNotificationRule(name).proposed);
    // Every entry is proposed until the team confirms it; lower this as entries are confirmed.
    expect(proposed.length).toBe(EVENT_NAMES.length);
  });

  it('cannot be changed while the system runs', () => {
    const rule = getNotificationRule('request.confirmed');
    expect(() => {
      (rule as { proposed: boolean }).proposed = false;
    }).toThrow();
    expect(() => {
      (NOTIFICATION_CATALOGUE as Record<string, unknown>)['request.confirmed'] = undefined;
    }).toThrow();
  });
});

describe('lookup', () => {
  it('returns the rule for a known event', () => {
    expect(getNotificationRule('request.confirmed')).toBe(
      NOTIFICATION_CATALOGUE['request.confirmed'],
    );
  });

  it('refuses names that are not domain events, including object property names', () => {
    for (const bad of [
      '',
      '  ',
      'request.invented',
      'REQUEST.CONFIRMED',
      'constructor',
      '__proto__',
      'toString',
    ]) {
      expect(() => getNotificationRule(bad), bad).toThrow(DomainError);
      expect(() => getNotificationRule(bad), bad).toThrow(
        expect.objectContaining({ code: 'NOT_FOUND' }),
      );
    }
  });

  it('returns the channels for an audience, and none for others', () => {
    expect(channelsFor('request.confirmed', 'customer')).toEqual(['push', 'in_app']);
    expect(channelsFor('request.confirmed', 'ops')).toEqual([]);
    expect(channelsFor('request.status_changed', 'customer')).toEqual([]);
  });

  it('answers the same every time it is asked', () => {
    expect(getNotificationRule('payment.succeeded')).toBe(getNotificationRule('payment.succeeded'));
    expect(notifyingEvents()).toEqual(notifyingEvents());
  });

  it('lists the events that send a message', () => {
    const names = notifyingEvents();
    expect(names).toContain('request.confirmed');
    expect(names).not.toContain('location.updated');
    for (const name of names) expect(getNotificationRule(name).kind).toBe('notify');
  });
});

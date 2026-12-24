import { DomainError, EVENT_NAMES } from '@dm/contracts';
import { describe, expect, it } from 'vitest';
import {
  getNotificationRule,
  parseTemplate,
  renderTemplate,
  SEED_TEMPLATES,
  variablesFor,
} from '../index.js';

const good = {
  event: 'request.confirmed',
  audience: 'customer',
  channel: 'push',
  subject: 'Order confirmed',
  body: 'Hi {{recipientName}}, order {{orderNumber}} is confirmed.',
};

function fieldsOf(input: unknown): Record<string, string> {
  try {
    parseTemplate(input);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('VALIDATION_FAILED');
    return (error as DomainError).details!['fields'] as Record<string, string>;
  }
  throw new Error('Expected the template to be refused');
}

describe('seed templates', () => {
  it('has exactly one template for every message in the catalogue', () => {
    const expected = EVENT_NAMES.flatMap((event) => {
      const rule = getNotificationRule(event);
      if (rule.kind === 'none') return [];
      return rule.deliveries.flatMap((d) => d.channels.map((c) => `${event} ${d.audience} ${c}`));
    });
    const seeded = SEED_TEMPLATES.map((t) => `${t.event} ${t.audience} ${t.channel}`);
    expect(seeded.sort()).toEqual(expected.sort());
    expect(new Set(seeded).size).toBe(seeded.length);
  });

  it('passes the same checks as a template saved by an admin', () => {
    for (const template of SEED_TEMPLATES) expect(parseTemplate(template)).toEqual(template);
  });

  it('can be filled completely from the blanks listed for its event', () => {
    for (const template of SEED_TEMPLATES) {
      const values = Object.fromEntries(variablesFor(template.event).map((name) => [name, 'x']));
      const filled = renderTemplate(template, values);
      expect(`${filled.subject ?? ''}${filled.body}`, template.event).not.toMatch(/[{}]/);
    }
  });
});

describe('saving rules', () => {
  it('accepts a good template, and an SMS with no subject', () => {
    expect(parseTemplate(good)).toEqual(good);
    const sms = { event: 'sos.created', audience: 'emergency_contacts', channel: 'sms' };
    expect(parseTemplate({ ...sms, body: '{{personName}} needs help' }).subject).toBeNull();
  });

  it('refuses a blank the event cannot fill, in the body or the subject', () => {
    expect(fieldsOf({ ...good, body: 'Pay {{amount}}' })['body']).toContain('amount');
    expect(fieldsOf({ ...good, subject: '{{nickname}}' })['subject']).toContain('nickname');
    for (const name of ['constructor', 'toString']) {
      expect(fieldsOf({ ...good, body: `{{${name}}}` })['body']).toContain(name);
    }
  });

  it('refuses blanks that are written wrongly', () => {
    for (const body of ['{orderNumber}', '{{ orderNumber }}', '{{orderNumber}', '{{}}', 'a } b']) {
      expect(fieldsOf({ ...good, body })['body'], body).toContain('broken blank');
    }
  });

  it('refuses messages the catalogue does not send', () => {
    for (const change of [
      { channel: 'sms', subject: null },
      { audience: 'finance' },
      { event: 'location.updated' },
    ]) {
      expect(fieldsOf({ ...good, ...change })['event']).toBe('the catalogue sends no such message');
    }
  });

  it('refuses bad input', () => {
    for (const input of [undefined, null, 'text', 5, []]) expect(fieldsOf(input)).toBeDefined();
    expect(fieldsOf({ ...good, event: 'constructor' })).toHaveProperty('event');
    expect(fieldsOf({ ...good, audience: 'everyone' })).toHaveProperty('audience');
    expect(fieldsOf({ ...good, channel: 'fax' })).toHaveProperty('channel');
    expect(fieldsOf({ ...good, extra: 1 })).toHaveProperty('request');
    for (const body of [undefined, 5, '', '   ', 'a'.repeat(2001), 'a\u0000b', 'a\ud800']) {
      expect(fieldsOf({ ...good, body }), String(body)).toHaveProperty('body');
    }
    for (const subject of [null, 5, '', 'a'.repeat(201), 'one\ntwo']) {
      expect(fieldsOf({ ...good, subject }), String(subject)).toHaveProperty('subject');
    }
    expect(
      fieldsOf({ ...good, event: 'sos.created', audience: 'ops', channel: 'sms', body: 'x' }),
    ).toHaveProperty('subject');
  });
});

describe('filling in', () => {
  it('replaces every blank, once only', () => {
    const filled = renderTemplate(good, { recipientName: '{{orderNumber}} $&', orderNumber: 'A1' });
    expect(filled.body).toBe('Hi {{orderNumber}} $&, order A1 is confirmed.');
  });

  it('refuses to produce a message with a value missing or empty', () => {
    expect(() => renderTemplate(good, { recipientName: 'Amina' })).toThrow(DomainError);
    expect(() => renderTemplate(good, { recipientName: 'Amina', orderNumber: ' ' })).toThrow(
      DomainError,
    );
  });
});

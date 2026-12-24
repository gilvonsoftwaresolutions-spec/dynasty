import { DomainError, isEventName, type EventName } from '@dm/contracts';
import { NOTIFICATION_CATALOGUE } from './catalogue.js';
import {
  AUDIENCES,
  CHANNELS,
  type Audience,
  type Channel,
  type NotificationRule,
} from './types.js';
import { variablesFor } from './variables.js';

export const MAX_SUBJECT_LENGTH = 200;
export const MAX_BODY_LENGTH = 2000;

export interface TemplateKey {
  event: EventName;
  audience: Audience;
  channel: Channel;
}

export interface TemplateContent {
  /** Email subject, or push and in-app title. Always null for SMS. */
  subject: string | null;
  body: string;
}

export type TemplateInput = TemplateKey & TemplateContent;

const BLANK = /\{\{([A-Za-z]+)\}\}/g;
// Control characters and unpaired surrogates, which the database or a provider would refuse.
const BAD_IN_BODY = /[^\P{Cc}\n\r\t]|\p{Cs}/u;
const BAD_IN_SUBJECT = /[\p{Cc}\p{Cs}\u2028\u2029]/u;
const FIELDS = ['event', 'audience', 'channel', 'subject', 'body'];

export function invalid(fields: Record<string, string>): DomainError {
  return new DomainError('VALIDATION_FAILED', 'The request is not valid', { fields });
}

/** What is wrong with one piece of text, or undefined when it can be saved. */
function problemWith(text: string, max: number, bad: RegExp, allowed: readonly string[]) {
  if (text.trim() === '') return 'must not be empty';
  if (text.length > max) return `must be at most ${max} characters`;
  if (bad.test(text)) return 'contains characters that are not allowed';
  if (/[{}]/.test(text.replace(BLANK, ''))) return 'has a broken blank; write it as {{name}}';
  const unknown = [...text.matchAll(BLANK)]
    .map((match) => match[1]!)
    .filter((name) => !allowed.includes(name));
  if (unknown.length) {
    return `uses blanks this event cannot fill: ${[...new Set(unknown)].join(', ')}. Allowed: ${allowed.join(', ')}`;
  }
  return undefined;
}

/**
 * The only way untrusted data becomes a template. Refuses, at save time, a message the catalogue
 * does not send and any blank that would have no value when the message is sent.
 */
export function parseTemplate(input: unknown): TemplateInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw invalid({ body: 'send a JSON object' });
  }
  const data = input as Record<string, unknown>;
  const fields: Record<string, string> = {};
  if (Object.keys(data).some((key) => !FIELDS.includes(key))) {
    fields['request'] = `only these fields are allowed: ${FIELDS.join(', ')}`;
  }

  const { event, audience, channel, body } = data;
  const subject = data['subject'] ?? null;
  if (!isEventName(event)) fields['event'] = 'is not a known event';
  if (!AUDIENCES.includes(audience as Audience)) fields['audience'] = 'is not a known audience';
  if (!CHANNELS.includes(channel as Channel)) fields['channel'] = 'is not a known channel';
  if (typeof body !== 'string') fields['body'] = 'must be text';
  if (subject !== null && typeof subject !== 'string') fields['subject'] = 'must be text';
  if (Object.keys(fields).length) throw invalid(fields);

  const template = { event, audience, channel, subject, body } as TemplateInput;
  const rule: NotificationRule = NOTIFICATION_CATALOGUE[template.event];
  const sent =
    rule.kind === 'notify' &&
    rule.deliveries.some(
      (d) => d.audience === template.audience && d.channels.includes(template.channel),
    );
  if (!sent) throw invalid({ event: 'the catalogue sends no such message' });

  const allowed = variablesFor(template.event);
  if (template.channel === 'sms') {
    if (template.subject !== null) fields['subject'] = 'an SMS has no subject';
  } else if (template.subject === null) {
    fields['subject'] = 'is required for this channel';
  } else {
    const problem = problemWith(template.subject, MAX_SUBJECT_LENGTH, BAD_IN_SUBJECT, allowed);
    if (problem) fields['subject'] = problem;
  }
  const problem = problemWith(template.body, MAX_BODY_LENGTH, BAD_IN_BODY, allowed);
  if (problem) fields['body'] = problem;
  if (Object.keys(fields).length) throw invalid(fields);
  return template;
}

/**
 * Fills the blanks. Refuses to produce a message with a value missing. Values are inserted once,
 * so text such as "{{amount}}" inside a name stays as it is.
 */
export function renderTemplate(
  template: TemplateContent,
  values: Readonly<Record<string, string>>,
): TemplateContent {
  const fill = (text: string) =>
    text.replace(BLANK, (_blank, name: string) => {
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (typeof value !== 'string' || value.trim() === '') {
        throw invalid({ [name]: 'has no value' });
      }
      return value;
    });
  return {
    subject: template.subject === null ? null : fill(template.subject),
    body: fill(template.body),
  };
}

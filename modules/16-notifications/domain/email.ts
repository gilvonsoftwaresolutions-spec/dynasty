import { DomainError, type EmailMessage } from '@dm/contracts';

// Task 159. What may be emailed, and why a send can fail.

/** The `reason` of an `EmailSendError`. */
export const EMAIL_FAILURE = Object.freeze({
  /** No answer in time. The message may or may not have been sent. */
  TIMED_OUT: 'timed out',
  /** Not reached, or a temporary refusal. After a broken connection it may have been sent. */
  UNAVAILABLE: 'provider unavailable',
  /** No encrypted connection with a trusted certificate. Nothing was sent. */
  INSECURE: 'secure connection failed',
  AUTHENTICATION: 'authentication failed',
  /** The server will not deliver to this address. */
  ADDRESS_REFUSED: 'address refused',
  REJECTED: 'rejected',
});
export type EmailFailure = (typeof EMAIL_FAILURE)[keyof typeof EMAIL_FAILURE];

/**
 * A valid message was not accepted by the mail server, or nobody knows whether it was.
 * It never carries an address, the subject, the text or the password, so it is safe to log.
 */
export class EmailSendError extends Error {
  constructor(
    readonly reason: EmailFailure,
    /** The server's SMTP reply code, when there was one. */
    readonly providerStatus?: number,
  ) {
    super(`Email send failed: ${reason}${providerStatus ? ` (${providerStatus})` : ''}`);
    this.name = 'EmailSendError';
  }
}

/** One plain address: no display name, list, spaces or line breaks. */
const ADDRESS = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/;

export const isEmailAddress = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 254 && ADDRESS.test(value);

const hasText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

/** Checks a message before anything is sent. The error names fields, never their values. */
export function parseEmailMessage(message: EmailMessage): EmailMessage {
  const { to, subject, text, html } = (message ?? {}) as Partial<EmailMessage>;
  const fields: Record<string, string> = {};
  if (!isEmailAddress(to)) fields['to'] = 'must be one email address';
  // A line break in a subject could add headers to the email.
  if (!hasText(subject) || /[\r\n]/.test(subject)) fields['subject'] = 'must be one line of text';
  if (!hasText(text)) fields['text'] = 'must be non-empty text';
  if (html !== undefined && !hasText(html)) fields['html'] = 'must be non-empty text, or left out';
  if (Object.keys(fields).length) {
    throw new DomainError('VALIDATION_FAILED', 'The email message is not valid', { fields });
  }
  return { to: to!, subject: subject!, text: text!, ...(html === undefined ? {} : { html }) };
}

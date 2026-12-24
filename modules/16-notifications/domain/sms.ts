import { DomainError, type SmsMessage } from '@dm/contracts';

// Task 158. What may be sent by SMS, and why a send can fail.

/** The `reason` of an `SmsSendError`. */
export const SMS_FAILURE = Object.freeze({
  /** No answer in time. The message may or may not have been sent. */
  TIMED_OUT: 'timed out',
  /** Not reached, or a server error. After a broken connection the message may have been sent. */
  UNAVAILABLE: 'provider unavailable',
  /** The provider answered with something unreadable. The message may have been sent. */
  BAD_ANSWER: 'unreadable provider answer',
  AUTHENTICATION: 'authentication failed',
  RATE_LIMITED: 'rate limited',
  /** The provider will not send to this number (invalid, unsupported or opted out). */
  INVALID_NUMBER: 'number refused',
  /** The provider account has no credit left. */
  NO_BALANCE: 'insufficient balance',
  REJECTED: 'rejected',
});
export type SmsFailure = (typeof SMS_FAILURE)[keyof typeof SMS_FAILURE];

/**
 * A valid message was not accepted by the provider, or nobody knows whether it was.
 * It never carries the phone number, the text or the API key, so it is safe to log.
 */
export class SmsSendError extends Error {
  constructor(
    readonly reason: SmsFailure,
    /** The HTTP status or the provider's status code, when there was one. */
    readonly providerStatus?: number,
  ) {
    super(`SMS send failed: ${reason}${providerStatus ? ` (${providerStatus})` : ''}`);
    this.name = 'SmsSendError';
  }
}

/** One number only: a comma would make the provider send to several. */
const INTERNATIONAL_NUMBER = /^\+\d{8,15}$/;

/** Checks a message before anything is sent. The error names fields, never their values. */
export function parseSmsMessage(message: SmsMessage): SmsMessage {
  const { to, text } = (message ?? {}) as Partial<SmsMessage>;
  const fields: Record<string, string> = {};
  if (typeof to !== 'string' || !INTERNATIONAL_NUMBER.test(to)) {
    fields['to'] = 'must be one phone number in international format, for example +254700000000';
  }
  if (typeof text !== 'string' || !text.trim()) fields['text'] = 'must be non-empty text';
  if (Object.keys(fields).length) {
    throw new DomainError('VALIDATION_FAILED', 'The SMS message is not valid', { fields });
  }
  return { to: to!, text: text! };
}

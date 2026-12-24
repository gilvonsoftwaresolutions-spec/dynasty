import type { SmsMessage, SmsSender } from '@dm/contracts';
import { parseSmsMessage, SMS_FAILURE, SmsSendError, type SmsFailure } from '../../domain/sms.js';

/** From the Africa's Talking account. */
export interface SmsSettings {
  /** The application username. `sandbox` uses the provider's test system. */
  username: string;
  apiKey: string;
  /** Registered sender name or short code. Left out, the provider uses its default. */
  senderId?: string;
  /** How long to wait for the answer. Default 10 seconds. */
  timeoutMs?: number;
  /** Only tests change this. */
  apiUrl?: string;
}

/** Recipient status codes that mean the message was accepted: processed, sent, queued. */
const ACCEPTED = new Set([100, 101, 102]);

const RECIPIENT_FAILURES: Record<number, SmsFailure> = {
  403: SMS_FAILURE.INVALID_NUMBER,
  404: SMS_FAILURE.INVALID_NUMBER,
  405: SMS_FAILURE.NO_BALANCE,
  406: SMS_FAILURE.INVALID_NUMBER,
  500: SMS_FAILURE.UNAVAILABLE,
  501: SMS_FAILURE.UNAVAILABLE,
};

interface Answer {
  SMSMessageData?: {
    Recipients?: { statusCode?: number; messageId?: string }[];
  };
}

function httpFailure(status: number): SmsFailure {
  if (status === 401 || status === 403) return SMS_FAILURE.AUTHENTICATION;
  if (status === 429) return SMS_FAILURE.RATE_LIMITED;
  if (status >= 500) return SMS_FAILURE.UNAVAILABLE;
  return SMS_FAILURE.REJECTED;
}

const isTimeout = (error: unknown) => (error as Error)?.name === 'TimeoutError';

/**
 * The real SmsSender (Africa's Talking). It resolves only when the provider accepted the message,
 * which is not yet proof that the phone received it. Bad input rejects with `DomainError`, every
 * other failure with `SmsSendError`. It never retries, so one call is at most one message.
 * Missing settings fail here, at start. For tests use `FakeSmsSender`.
 */
export function createSmsSender({
  username,
  apiKey,
  senderId,
  timeoutMs = 10_000,
  apiUrl,
}: SmsSettings): SmsSender {
  if (!username?.trim() || !apiKey?.trim()) throw new Error('SMS needs a username and an API key');
  if (senderId !== undefined && !senderId.trim()) throw new Error('The SMS sender id is empty');
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('The SMS timeout must be a positive whole number of milliseconds');
  }
  const host = username === 'sandbox' ? 'api.sandbox' : 'api';
  const url = `${apiUrl ?? `https://${host}.africastalking.com`}/version1/messaging`;

  return {
    async send(message: SmsMessage): Promise<{ messageId: string }> {
      const { to, text } = parseSmsMessage(message);
      const form = new URLSearchParams({ username, to, message: text, bulkSMSMode: '1' });
      if (senderId) form.set('from', senderId);

      let status: number;
      let body: string;
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { apiKey, accept: 'application/json' },
          body: form,
          // A redirect would take the API key to another address.
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
        status = response.status;
        body = await response.text();
      } catch (error) {
        // The library's error is dropped on purpose: only the reason is safe to pass on.
        throw new SmsSendError(isTimeout(error) ? SMS_FAILURE.TIMED_OUT : SMS_FAILURE.UNAVAILABLE);
      }
      if (status < 200 || status >= 300) throw new SmsSendError(httpFailure(status), status);

      let answer: Answer | null;
      try {
        answer = JSON.parse(body) as Answer | null;
      } catch {
        throw new SmsSendError(SMS_FAILURE.BAD_ANSWER, status);
      }
      const recipients = answer?.SMSMessageData?.Recipients;
      if (!Array.isArray(recipients)) throw new SmsSendError(SMS_FAILURE.BAD_ANSWER, status);
      // An empty list is how the provider refuses a whole request, for example a bad sender id.
      const recipient = recipients[0];
      if (!recipient) throw new SmsSendError(SMS_FAILURE.REJECTED, status);
      const code = recipient.statusCode;
      if (typeof code !== 'number') throw new SmsSendError(SMS_FAILURE.BAD_ANSWER, status);
      if (!ACCEPTED.has(code)) {
        throw new SmsSendError(RECIPIENT_FAILURES[code] ?? SMS_FAILURE.REJECTED, code);
      }
      const { messageId } = recipient;
      if (!messageId || messageId === 'None') {
        throw new SmsSendError(SMS_FAILURE.BAD_ANSWER, code);
      }
      return { messageId };
    },
  };
}

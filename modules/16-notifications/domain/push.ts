import { DomainError, type PushMessage } from '@dm/contracts';

// Task 157. What may be pushed, and why a push can fail.

/** The `reason` values in `PushResult.failed`. */
export const PUSH_FAILURE = Object.freeze({
  /** The phone's token no longer works. The only reason for which the caller should delete it. */
  INVALID_TOKEN: 'invalid token',
  RATE_LIMITED: 'rate limited',
  UNAVAILABLE: 'provider unavailable',
  /** No answer in time. The phone may or may not receive the message. */
  TIMED_OUT: 'timed out',
  AUTHENTICATION: 'authentication failed',
  REJECTED: 'rejected',
  NOT_CONFIGURED: 'provider not configured',
});
export type PushFailure = (typeof PUSH_FAILURE)[keyof typeof PUSH_FAILURE];

export const isInvalidPushToken = (reason: string): boolean =>
  reason === PUSH_FAILURE.INVALID_TOKEN;

/** Both FCM and APNs stop at 4 KB. */
export const MAX_PAYLOAD_BYTES = 4096;
export const MAX_TOKEN_LENGTH = 4096;

const RESERVED_DATA_KEY = /^(aps$|from$|message_type$|google|gcm)/;

export interface PushContent {
  title: string;
  body: string;
  data: Record<string, string>;
}

export const apnsPayload = ({ title, body, data }: PushContent): string =>
  JSON.stringify({ ...data, aps: { alert: { title, body } } });

const invalid = (fields: Record<string, string>) =>
  new DomainError('VALIDATION_FAILED', 'The push message is not valid', { fields });

/** Checks a whole message before anything is sent. Repeated tokens are sent to once. */
export function parsePushMessage(message: PushMessage): PushContent & { tokens: string[] } {
  const { tokens, title, body, data = {} } = (message ?? {}) as Partial<PushMessage>;
  const fields: Record<string, string> = {};
  if (!Array.isArray(tokens) || tokens.some((token) => typeof token !== 'string')) {
    fields['tokens'] = 'must be a list of text values';
  }
  if (typeof title !== 'string' || !title.trim()) fields['title'] = 'must be non-empty text';
  if (typeof body !== 'string' || !body.trim()) fields['body'] = 'must be non-empty text';
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    fields['data'] = 'must be an object of text values';
  } else if (Object.values(data).some((value) => typeof value !== 'string')) {
    fields['data'] = 'every value must be text';
  } else if (Object.keys(data).some((key) => RESERVED_DATA_KEY.test(key))) {
    fields['data'] = 'uses a name reserved by Apple or Google';
  }
  if (Object.keys(fields).length) throw invalid(fields);

  const content = { title: title!, body: body!, data: { ...data } };
  if (Buffer.byteLength(apnsPayload(content)) > MAX_PAYLOAD_BYTES) {
    throw invalid({ body: `the message is larger than ${MAX_PAYLOAD_BYTES} bytes` });
  }
  return { ...content, tokens: [...new Set(tokens!)] };
}

/**
 * The port passes tokens only, so the provider is read from the token itself: an APNs device
 * token is hexadecimal; an FCM registration token never is (it contains ':' and other marks).
 */
export function providerOfToken(token: string): 'apns' | 'fcm' | undefined {
  if (!token || token.length > MAX_TOKEN_LENGTH || /\s/.test(token)) return undefined;
  return token.length >= 64 && /^(?:[0-9a-fA-F]{2})+$/.test(token) ? 'apns' : 'fcm';
}

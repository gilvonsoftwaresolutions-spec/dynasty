import type { PushMessage, PushResult, PushSender } from '@dm/contracts';
import { parsePushMessage, providerOfToken, PUSH_FAILURE } from '../../domain/push.js';
import { ApnsClient, type ApnsSettings } from './apns.js';
import { FcmClient, type FcmSettings } from './fcm.js';

export interface PushSettings {
  fcm?: FcmSettings;
  apns?: ApnsSettings;
  /** How long to wait for each answer. Default 10 seconds. */
  timeoutMs?: number;
  now?: () => number;
}

const AT_ONCE = 20;

export interface ClosablePushSender extends PushSender {
  /** Closes the connection to Apple. Call when the process stops. */
  close(): void;
}

/**
 * The real PushSender. A provider left out reports "provider not configured" for its tokens.
 * Wrong or incomplete credentials fail here, at start, not at the first message.
 * For tests use `InMemoryPushSender` from @dm/contracts.
 */
export function createPushSender({
  fcm,
  apns,
  timeoutMs = 10_000,
  now = Date.now,
}: PushSettings): ClosablePushSender {
  const clients = {
    fcm: fcm && new FcmClient(fcm, timeoutMs, now),
    apns: apns && new ApnsClient(apns, timeoutMs, now),
  };

  return {
    async send(message: PushMessage): Promise<PushResult> {
      const { tokens, ...content } = parsePushMessage(message);
      const reasons: (string | undefined)[] = [];
      let next = 0;
      const worker = async () => {
        while (next < tokens.length) {
          const index = next++;
          const token = tokens[index]!;
          const provider = providerOfToken(token);
          if (!provider) reasons[index] = PUSH_FAILURE.INVALID_TOKEN;
          else if (!clients[provider]) reasons[index] = PUSH_FAILURE.NOT_CONFIGURED;
          else reasons[index] = await clients[provider].send(token, content);
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, tokens.length) }, worker));

      const result: PushResult = { delivered: [], failed: [] };
      tokens.forEach((token, index) => {
        const reason = reasons[index];
        if (reason) result.failed.push({ token, reason });
        else result.delivered.push(token);
      });
      return result;
    },
    close: () => clients.apns?.close(),
  };
}

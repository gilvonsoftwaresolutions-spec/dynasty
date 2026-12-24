// Module 22 (task 223): tells the team when something breaks.
import { Logger } from '@nestjs/common';
import { mask, maskText } from './masking.js';

export interface Alerter {
  /** Never throws. Alerts with the same key are sent once per quiet period. */
  send(key: string, message: string, data?: Record<string, unknown>): Promise<void>;
}

interface Options {
  service: string;
  environment: string;
  /** A Slack or Google Chat style webhook. Without it, alerts only appear in the log. */
  webhookUrl?: string;
  quietMs?: number;
  post?: typeof fetch;
}

export function createAlerter(options: Options): Alerter {
  const logger = new Logger('Alert');
  const lastSent = new Map<string, number>();
  const { webhookUrl, post = fetch, quietMs = 15 * 60_000 } = options;

  return {
    async send(key, message, data) {
      const previous = lastSent.get(key);
      if (previous !== undefined && Date.now() - previous < quietMs) return;
      lastSent.set(key, Date.now()); // Before sending, so two at once give one alert.
      logger.error(message, data ?? {});
      if (!webhookUrl) return;

      const details = data ? ` ${JSON.stringify(mask(data))}` : '';
      const text = `[${options.environment}] ${options.service}: ${maskText(message)}${details}`;
      try {
        const response = await post(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error();
      } catch {
        lastSent.delete(key); // Not delivered, so the next one is tried.
        logger.warn('The alert could not be sent', { key });
      }
    },
  };
}

import type { PushMessage, PushResult, PushSender } from '../ports/push.js';

export class InMemoryPushSender implements PushSender {
  readonly sent: PushMessage[] = [];

  /** Tokens that count as no longer valid, for tests of the failure path. */
  constructor(private readonly invalidTokens: ReadonlySet<string> = new Set()) {}

  async send(message: PushMessage): Promise<PushResult> {
    this.sent.push(message);
    const result: PushResult = { delivered: [], failed: [] };
    for (const token of message.tokens) {
      if (this.invalidTokens.has(token)) result.failed.push({ token, reason: 'invalid token' });
      else result.delivered.push(token);
    }
    return result;
  }
}

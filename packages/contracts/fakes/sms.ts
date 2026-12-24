import type { SmsMessage, SmsSender } from '../ports/sms.js';
import { sequence } from './clock.js';

export class InMemorySmsSender implements SmsSender {
  readonly sent: SmsMessage[] = [];
  private readonly nextId = sequence('sms');

  async send(message: SmsMessage): Promise<{ messageId: string }> {
    if (!/^\+\d{8,15}$/.test(message.to)) throw new RangeError('Not an international phone number');
    this.sent.push(message);
    return { messageId: this.nextId() };
  }
}

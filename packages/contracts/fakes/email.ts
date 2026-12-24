import type { EmailMessage, EmailSender } from '../ports/email.js';
import { sequence } from './clock.js';

export class InMemoryEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];
  private readonly nextId = sequence('email');

  async send(message: EmailMessage): Promise<{ messageId: string }> {
    if (!message.to.includes('@')) throw new RangeError('Not an email address');
    this.sent.push(message);
    return { messageId: this.nextId() };
  }
}

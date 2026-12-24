import { InMemoryEmailSender, type EmailMessage } from '@dm/contracts';
import { EmailSendError, parseEmailMessage, type EmailFailure } from '../../domain/email.js';

/**
 * The fake EmailSender for tests: nothing leaves the computer. It refuses the same input as the
 * real adapter, and can act out a timeout or a provider error for chosen addresses.
 */
export class FakeEmailSender extends InMemoryEmailSender {
  constructor(private readonly failures: ReadonlyMap<string, EmailFailure> = new Map()) {
    super();
  }

  override async send(message: EmailMessage): Promise<{ messageId: string }> {
    const checked = parseEmailMessage(message);
    const reason = this.failures.get(checked.to);
    if (reason) throw new EmailSendError(reason);
    return super.send(checked);
  }
}

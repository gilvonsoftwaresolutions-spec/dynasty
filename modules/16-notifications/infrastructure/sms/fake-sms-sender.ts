import { InMemorySmsSender, type SmsMessage } from '@dm/contracts';
import { parseSmsMessage, SmsSendError, type SmsFailure } from '../../domain/sms.js';

/**
 * The fake SmsSender for tests: nothing leaves the computer. It refuses the same input as the real
 * adapter, and can act out a timeout or a provider error for chosen numbers.
 */
export class FakeSmsSender extends InMemorySmsSender {
  constructor(private readonly failures: ReadonlyMap<string, SmsFailure> = new Map()) {
    super();
  }

  override async send(message: SmsMessage): Promise<{ messageId: string }> {
    const checked = parseSmsMessage(message);
    const reason = this.failures.get(checked.to);
    if (reason) throw new SmsSendError(reason);
    return super.send(checked);
  }
}

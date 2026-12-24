import { DomainError } from '../errors.js';
import type {
  DarajaGateway,
  MpesaOutcome,
  StkPushRequest,
  StkQueryResult,
} from '../ports/daraja.js';
import { sequence } from './clock.js';

/** Records every call. Payments stay `pending` until a test calls `settle`. */
export class FakeDarajaGateway implements DarajaGateway {
  readonly calls: { method: string; args: unknown }[] = [];
  private readonly payments = new Map<string, StkQueryResult>();
  private readonly nextCheckout = sequence('ws_CO');
  private readonly nextConversation = sequence('AG');

  async stkPush(request: StkPushRequest): Promise<{ checkoutRequestId: string }> {
    this.record('stkPush', request);
    if (!Number.isInteger(request.amount) || request.amount < 1)
      throw new RangeError('Amount must be whole shillings, at least 1');
    const checkoutRequestId = this.nextCheckout();
    this.payments.set(checkoutRequestId, { status: 'pending' });
    return { checkoutRequestId };
  }

  async stkQuery(checkoutRequestId: string): Promise<StkQueryResult> {
    this.record('stkQuery', { checkoutRequestId });
    return this.find(checkoutRequestId);
  }

  async registerC2bUrls(urls: {
    confirmationUrl: string;
    validationUrl: string;
  }): Promise<{ accepted: boolean }> {
    this.record('registerC2bUrls', urls);
    return { accepted: true };
  }

  async transactionStatus(transactionId: string): Promise<StkQueryResult> {
    this.record('transactionStatus', { transactionId });
    return this.find(transactionId);
  }

  async b2c(request: {
    amount: number;
    phone: string;
    remarks: string;
  }): Promise<{ conversationId: string }> {
    this.record('b2c', request);
    return { conversationId: this.nextConversation() };
  }

  async b2b(request: {
    amount: number;
    receiverShortCode: string;
    accountReference: string;
  }): Promise<{ conversationId: string }> {
    this.record('b2b', request);
    return { conversationId: this.nextConversation() };
  }

  async reversal(request: {
    transactionId: string;
    amount: number;
    remarks: string;
  }): Promise<{ conversationId: string }> {
    this.record('reversal', request);
    return { conversationId: this.nextConversation() };
  }

  /** Test helper: decide how a payment ended. */
  settle(
    checkoutRequestId: string,
    status: Exclude<MpesaOutcome, 'pending'>,
    receipt?: string,
  ): void {
    this.find(checkoutRequestId);
    this.payments.set(checkoutRequestId, receipt ? { status, receipt } : { status });
  }

  private find(id: string): StkQueryResult {
    const found = this.payments.get(id);
    if (!found) throw new DomainError('NOT_FOUND', 'Unknown payment');
    return found;
  }

  private record(method: string, args: unknown): void {
    this.calls.push({ method, args });
  }
}

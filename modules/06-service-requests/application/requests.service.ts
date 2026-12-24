import { randomUUID } from 'node:crypto';
import { DomainError, type PromoValidator, type QuoteProvider } from '@dm/contracts';
import { ServiceExtensions } from './extensions.js';
import type { AlsoWrite, RequestStore, ServiceRequest } from './requests.js';

export interface CreateRequest {
  /** From the sign-in, never from what the caller sent. */
  customerId: string;
  quoteId: string;
  /** For the service's extension, passed on untouched. The calling module has checked it. */
  input?: Record<string, unknown>;
  /** For modules 07, 08 and 09: their details, saved in the same transaction. */
  alsoWrite?: AlsoWrite;
}

export interface RequestWithDetails {
  request: ServiceRequest;
  /** From the service's extension. Empty when the service has none. */
  details: Record<string, unknown>;
}

export interface Created {
  request: ServiceRequest;
  /** False when this quote already had its request, which is returned unchanged. */
  created: boolean;
}

/** The one way to create a request, over HTTP and from other modules. */
export class RequestsService {
  constructor(
    private readonly store: RequestStore,
    private readonly quotes: QuoteProvider,
    private readonly promos: PromoValidator,
    private readonly extensions = new ServiceExtensions(),
  ) {}

  /**
   * One request of this customer, with its service's details. Anyone else's looks the same as
   * one that does not exist.
   */
  async read(requestId: string, customerId: string): Promise<RequestWithDetails> {
    const request = await this.store.findById(requestId);
    if (!request || request.customerId !== customerId) {
      throw new DomainError('NOT_FOUND', 'Unknown request');
    }
    const extension = this.extensions.get(request.serviceType);
    const details = await extension?.onRead({ requestId: request.id, customerId });
    return { request, details: details ?? {} };
  }

  async create({ customerId, quoteId, input, alsoWrite }: CreateRequest): Promise<Created> {
    // Looked up first: a used quote is no longer valid, but a repeat must get its request back.
    const earlier = await this.existing(quoteId, customerId);
    if (earlier) return earlier;

    let quote;
    try {
      quote = await this.quotes.getValidQuote(quoteId, customerId);
    } catch (error) {
      // The same request may have used the quote a moment ago.
      const meanwhile = await this.existing(quoteId, customerId);
      if (meanwhile) return meanwhile;
      throw error;
    }
    if (quote.customerId !== customerId) throw unknownQuote();

    const promoCode = quote.promoCode ?? null;
    const request = await this.store.insert(
      {
        id: randomUUID(),
        customerId,
        serviceType: quote.serviceType,
        quoteId,
        amount: quote.amount,
        promoCode,
      },
      async (tx, saved) => {
        await alsoWrite?.(tx, saved);
        await this.extensions.get(saved.serviceType)?.onCreate({
          requestId: saved.id,
          customerId,
          ...(input && { input }),
          tx,
        });
        // Last, so that little can fail after the code is reserved. The quoted amount already
        // includes any discount, so the answer does not change the total.
        if (promoCode) await this.promos.reserve(promoCode, customerId, saved.id, saved.amount);
      },
    );
    if (!request) {
      const winner = await this.existing(quoteId, customerId);
      if (winner) return winner;
      throw unknownQuote();
    }
    // Only after saving, so a failure never uses up a quote without giving a request. If this
    // call fails, repeating the request runs it again.
    await this.quotes.markConsumed(quoteId, request.id);
    return { request, created: true };
  }

  private async existing(quoteId: string, customerId: string): Promise<Created | undefined> {
    const request = await this.store.findByQuote(quoteId);
    if (!request) return undefined;
    // Another customer's quote looks the same as one that does not exist.
    if (request.customerId !== customerId) throw unknownQuote();
    await this.quotes.markConsumed(quoteId, request.id);
    return { request, created: false };
  }
}

const unknownQuote = () => new DomainError('NOT_FOUND', 'Unknown quote');

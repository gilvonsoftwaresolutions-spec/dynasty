import { DomainError } from '../errors.js';
import type { Quote, QuoteProvider } from '../ports/quote.js';
import type { Clock } from './clock.js';

export class InMemoryQuoteProvider implements QuoteProvider {
  private readonly quotes = new Map<string, Quote>();
  private readonly consumed = new Map<string, string>();

  constructor(private readonly now: Clock = () => new Date()) {}

  /** Test helper: add a quote. */
  add(quote: Quote): void {
    this.quotes.set(quote.id, quote);
  }

  consumedBy(quoteId: string): string | undefined {
    return this.consumed.get(quoteId);
  }

  async getValidQuote(quoteId: string, customerId: string): Promise<Quote> {
    const quote = this.quotes.get(quoteId);
    if (!quote || quote.customerId !== customerId)
      throw new DomainError('NOT_FOUND', 'Unknown quote');
    if (this.consumed.has(quoteId) || new Date(quote.expiresAt) <= this.now()) {
      throw new DomainError('QUOTE_EXPIRED', 'The quote has expired or was already used');
    }
    return quote;
  }

  async markConsumed(quoteId: string, requestId: string): Promise<void> {
    if (!this.quotes.has(quoteId)) throw new DomainError('NOT_FOUND', 'Unknown quote');
    if (!this.consumed.has(quoteId)) this.consumed.set(quoteId, requestId);
  }
}

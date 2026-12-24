import type { ServiceType } from '../statuses.js';

// Used when a request is created from a validated quote (task 41; real engine in task 106).
// "Expired or consumed quote returns QUOTE_EXPIRED" is from the guide. The rest is PROPOSED.
export interface Quote {
  id: string;
  customerId: string;
  serviceType: ServiceType;
  /** Whole Kenyan shillings. */
  amount: number;
  expiresAt: string;
  /** The promo code the quote was priced with, if any (task 41 reserves it). */
  promoCode?: string;
}

export interface QuoteProvider {
  /** Rejects with QUOTE_EXPIRED when expired or already used, NOT_FOUND when unknown. */
  getValidQuote(quoteId: string, customerId: string): Promise<Quote>;
  /** Marks the quote used by this request. */
  markConsumed(quoteId: string, requestId: string): Promise<void>;
}

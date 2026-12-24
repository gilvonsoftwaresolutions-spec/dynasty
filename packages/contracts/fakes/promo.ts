import type { PromoResult, PromoValidator } from '../ports/promo.js';

/** The default until task 178 exists: no promo ever gives a discount. */
export class NoDiscountPromoValidator implements PromoValidator {
  async reserve(): Promise<PromoResult> {
    return { discountAmount: 0 };
  }

  async apply(): Promise<PromoResult> {
    return { discountAmount: 0 };
  }
}

/** Promo codes with a fixed discount each. A request keeps its first reservation. */
export class InMemoryPromoValidator implements PromoValidator {
  private readonly reservations = new Map<string, PromoResult>();

  constructor(private readonly discounts: Readonly<Record<string, number>> = {}) {}

  async reserve(
    promoCode: string,
    _customerId: string,
    requestId: string,
    amount: number,
  ): Promise<PromoResult> {
    const existing = this.reservations.get(requestId);
    if (existing) return existing;
    const result = this.price(promoCode, amount);
    this.reservations.set(requestId, result);
    return result;
  }

  async apply(promoCode: string, _customerId: string, amount: number): Promise<PromoResult> {
    return this.price(promoCode, amount);
  }

  private price(promoCode: string, amount: number): PromoResult {
    return { discountAmount: Math.min(Math.max(this.discounts[promoCode] ?? 0, 0), amount) };
  }
}

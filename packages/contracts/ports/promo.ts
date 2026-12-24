// `reserve` has the exact arguments given in the guide (task 41):
// PromoValidator.reserve(promo_code, customer_id, request_id, amount), called inside the creation
// transaction. The default implementation gives no discount until task 178.
// `apply` (task 105: apply a promo to a quote) and the result shape are PROPOSED.
export interface PromoResult {
  /** Whole Kenyan shillings, from 0 up to the amount. */
  discountAmount: number;
}

export interface PromoValidator {
  /** Reserving twice for the same request returns the same result and reserves once. */
  reserve(
    promoCode: string,
    customerId: string,
    requestId: string,
    amount: number,
  ): Promise<PromoResult>;
  apply(promoCode: string, customerId: string, amount: number): Promise<PromoResult>;
}

// Owned by Module 12. The guide names the calls: STK, Query, C2B register, Transaction Status,
// B2C, B2B and Reversal (task 109). Field names are PROPOSED; amounts are whole Kenyan shillings.
export type MpesaOutcome = 'pending' | 'succeeded' | 'failed' | 'unknown';

export interface StkPushRequest {
  amount: number;
  /** International format, for example +254700000000. */
  phone: string;
  accountReference: string;
  description: string;
}

export interface StkQueryResult {
  status: MpesaOutcome;
  /** The M-Pesa receipt number, present once the payment succeeded. */
  receipt?: string;
}

export interface DarajaGateway {
  stkPush(request: StkPushRequest): Promise<{ checkoutRequestId: string }>;
  /** Rejects with NOT_FOUND for an unknown checkoutRequestId. */
  stkQuery(checkoutRequestId: string): Promise<StkQueryResult>;
  registerC2bUrls(urls: {
    confirmationUrl: string;
    validationUrl: string;
  }): Promise<{ accepted: boolean }>;
  transactionStatus(transactionId: string): Promise<StkQueryResult>;
  b2c(request: {
    amount: number;
    phone: string;
    remarks: string;
  }): Promise<{ conversationId: string }>;
  b2b(request: {
    amount: number;
    receiverShortCode: string;
    accountReference: string;
  }): Promise<{ conversationId: string }>;
  reversal(request: {
    transactionId: string;
    amount: number;
    remarks: string;
  }): Promise<{ conversationId: string }>;
}

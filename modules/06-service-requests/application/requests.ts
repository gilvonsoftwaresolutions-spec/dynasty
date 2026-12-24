import type { RequestStatus, ServiceType } from '@dm/contracts';
import type { Transaction } from '@dm/platform';

/** The part of a request that every service shares. */
export interface ServiceRequest {
  id: string;
  customerId: string;
  serviceType: ServiceType;
  status: RequestStatus;
  quoteId: string;
  /** Whole Kenyan shillings. */
  amount: number;
  createdAt: string;
}

export interface NewRequest {
  id: string;
  customerId: string;
  serviceType: ServiceType;
  quoteId: string;
  amount: number;
  promoCode: string | null;
}

/** Writes that must be saved together with the request, or not at all. */
export type AlsoWrite = (tx: Transaction, request: ServiceRequest) => Promise<void>;

export interface RequestStore {
  findById(requestId: string): Promise<ServiceRequest | undefined>;
  findByQuote(quoteId: string): Promise<ServiceRequest | undefined>;
  /**
   * Saves the request, its request.created event and `alsoWrite` in one transaction. Returns
   * undefined, and saves nothing, when the quote already has a request.
   */
  insert(request: NewRequest, alsoWrite: AlsoWrite): Promise<ServiceRequest | undefined>;
}

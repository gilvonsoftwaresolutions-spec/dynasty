import type { ServiceType } from '@dm/contracts';

export interface Service {
  type: ServiceType;
  name: string;
  active: boolean;
  settings: {
    offerTimeoutSeconds: number;
    maxOffers: number;
    paymentWindowMinutes: number;
    providerLocationStaleAfterSeconds: number;
  };
  updatedAt: string;
}

export interface CatalogueStore {
  /** Every service, on or off, in the order of SERVICE_TYPES. */
  list(): Promise<Service[]>;
}

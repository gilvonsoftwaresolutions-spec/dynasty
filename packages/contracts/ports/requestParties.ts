// The build guide never describes this port; only the name appears (task 437). Everything here is
// PROPOSED from the name: who takes part in a request, so modules can check "is this caller allowed".
/** `providerId` and `restaurantId` are user ids: those who may sign in and see the request. */
export interface RequestPartiesInfo {
  requestId: string;
  customerId: string;
  providerId?: string;
  restaurantId?: string;
}

export interface RequestParties {
  /** Returns null when the request does not exist. */
  get(requestId: string): Promise<RequestPartiesInfo | null>;
  isParty(requestId: string, userId: string): Promise<boolean>;
  /** The requests in which this user takes part in this way (task 45). Empty when there are none. */
  listRequestIds(userId: string, as: 'provider' | 'restaurant'): Promise<string[]>;
}

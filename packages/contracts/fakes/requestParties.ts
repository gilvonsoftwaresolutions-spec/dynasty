import type { RequestParties, RequestPartiesInfo } from '../ports/requestParties.js';

export class InMemoryRequestParties implements RequestParties {
  private readonly requests = new Map<string, RequestPartiesInfo>();

  add(parties: RequestPartiesInfo): void {
    this.requests.set(parties.requestId, parties);
  }

  async get(requestId: string): Promise<RequestPartiesInfo | null> {
    return this.requests.get(requestId) ?? null;
  }

  async isParty(requestId: string, userId: string): Promise<boolean> {
    const p = this.requests.get(requestId);
    return !!p && [p.customerId, p.providerId, p.restaurantId].includes(userId);
  }

  async listRequestIds(userId: string, as: 'provider' | 'restaurant'): Promise<string[]> {
    const key = as === 'provider' ? 'providerId' : 'restaurantId';
    return [...this.requests.values()].filter((p) => p[key] === userId).map((p) => p.requestId);
  }
}

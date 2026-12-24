import { DomainError, type RequestParties, type RequestStatus, type Role } from '@dm/contracts';
import { ServiceExtensions } from './extensions.js';
import type { RequestWithDetails } from './requests.service.js';
import type { ServiceRequest } from './requests.js';

/** Who is looking, from the sign-in. */
export interface Viewer {
  userId: string;
  roles: readonly Role[];
}

export interface HistoryEntry {
  /** Null for the creation. */
  from: RequestStatus | null;
  to: RequestStatus;
  at: string;
  /** The user who made the change, or null for the system. Sent to admins only. */
  changedBy?: string | null;
}

/** All requests, or those of this customer together with those named. */
export type RequestScope = 'all' | { customerId: string | null; requestIds: readonly string[] };

export interface RequestReader {
  /** Newest first. `total` counts every request in the scope. */
  list(
    scope: RequestScope,
    limit: number,
    offset: number,
  ): Promise<{ requests: ServiceRequest[]; total: number }>;
  /** The request and its history, oldest first, as they were at one moment. */
  find(
    requestId: string,
  ): Promise<{ request: ServiceRequest; history: Required<HistoryEntry>[] } | undefined>;
}

/** Task 45: used until Modules 08 and 10 say who serves a request: nobody does. */
export const NO_PARTIES: RequestParties = {
  get: async () => null,
  isParty: async () => false,
  listRequestIds: async () => [],
};

const isProvider = ({ roles }: Viewer) => roles.includes('rider') || roles.includes('driver');

/**
 * Task 45: reading requests. A customer sees their own, a rider or driver those they serve, a
 * restaurant those of the restaurant, and an admin all. A user with more than one of these roles
 * sees all that any of them allows. Changes nothing.
 */
export class RequestViews {
  constructor(
    private readonly reader: RequestReader,
    private readonly parties: RequestParties,
    private readonly extensions = new ServiceExtensions(),
  ) {}

  async list(viewer: Viewer, limit: number, offset: number) {
    return this.reader.list(await this.scope(viewer), limit, offset);
  }

  /** A request the viewer may not see looks the same as one that does not exist. */
  async detail(
    requestId: string,
    viewer: Viewer,
  ): Promise<RequestWithDetails & { history: HistoryEntry[] }> {
    const found = await this.reader.find(requestId);
    if (!found || !(await this.maySee(found.request, viewer))) {
      throw new DomainError('NOT_FOUND', 'Unknown request');
    }
    const { request } = found;
    const details = await this.extensions
      .get(request.serviceType)
      ?.onRead({ requestId: request.id, customerId: request.customerId });
    const history = viewer.roles.includes('admin')
      ? found.history
      : found.history.map(({ from, to, at }) => ({ from, to, at }));
    return { request, details: details ?? {}, history };
  }

  private async scope(viewer: Viewer): Promise<RequestScope> {
    const { userId, roles } = viewer;
    if (roles.includes('admin')) return 'all';
    const [served, ofRestaurant] = await Promise.all([
      isProvider(viewer) ? this.parties.listRequestIds(userId, 'provider') : [],
      roles.includes('restaurant') ? this.parties.listRequestIds(userId, 'restaurant') : [],
    ]);
    return {
      customerId: roles.includes('customer') ? userId : null,
      requestIds: [...served, ...ofRestaurant],
    };
  }

  private async maySee(request: ServiceRequest, viewer: Viewer): Promise<boolean> {
    const { userId, roles } = viewer;
    if (roles.includes('admin')) return true;
    if (roles.includes('customer') && request.customerId === userId) return true;
    if (!isProvider(viewer) && !roles.includes('restaurant')) return false;
    const parties = await this.parties.get(request.id);
    return (
      (isProvider(viewer) && parties?.providerId === userId) ||
      (roles.includes('restaurant') && parties?.restaurantId === userId)
    );
  }
}

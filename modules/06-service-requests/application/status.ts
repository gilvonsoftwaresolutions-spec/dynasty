import { DomainError, type RequestStatus, type ServiceType } from '@dm/contracts';
import type { Transaction } from '@dm/platform';
import { ServiceExtensions } from './extensions.js';
import { canMove } from '../domain/status-machine.js';
import type { ServiceRequest } from './requests.js';

export interface VersionedRequest extends ServiceRequest {
  /** Goes up by one with every status change. */
  version: number;
}

export interface StatusStore {
  find(requestId: string, tx?: Transaction): Promise<VersionedRequest | undefined>;
  /**
   * Saves the new status and its events together, only if the version is still the one read.
   * Otherwise returns undefined and saves nothing.
   */
  move(
    current: VersionedRequest,
    to: RequestStatus,
    changedBy: string | null,
    tx?: Transaction,
    /** Saved together with the new status. Not run when nothing moves. */
    alsoWrite?: (tx: Transaction, moved: VersionedRequest) => Promise<void>,
  ): Promise<VersionedRequest | undefined>;
  /** Requests of this service still unpaid after this many minutes, oldest first. */
  findUnpaid(serviceType: ServiceType, olderThanMinutes: number): Promise<VersionedRequest[]>;
}

export interface StatusChange {
  requestId: string;
  to: RequestStatus;
  /** The user who did it. Left out when the system did. */
  changedBy?: string;
  /** To save the change together with the caller's own writes, or not at all. */
  tx?: Transaction;
}

export interface Changed {
  request: VersionedRequest;
  /** False when the request already had this status: nothing was saved or announced. */
  changed: boolean;
}

/**
 * The only way to change the status of a request. Modules 07, 08, 09, 10 and 13 call this; they
 * check who may ask, and this checks that the move is allowed.
 */
export class RequestStatusService {
  constructor(
    private readonly store: StatusStore,
    private readonly extensions = new ServiceExtensions(),
  ) {}

  async change({ requestId, to, changedBy, tx }: StatusChange): Promise<Changed> {
    const current = await this.require(requestId, tx);
    if (current.status === to) return { request: current, changed: false };
    if (!canMove(current.status, to)) {
      throw new DomainError('INVALID_STATE', `A ${current.status} request cannot become ${to}`);
    }
    // Every cancellation passes here, whoever asked, so the service is always told.
    const extension = to === 'cancelled' ? this.extensions.get(current.serviceType) : undefined;
    const moved = await this.store.move(
      current,
      to,
      changedBy ?? null,
      tx,
      extension &&
        ((open, { id, customerId }) => extension.onCancel({ requestId: id, customerId, tx: open })),
    );
    if (moved) return { request: moved, changed: true };
    // Someone else changed it first. Nothing is retried: the caller decided on old facts.
    const now = await this.require(requestId, tx);
    if (now.status === to) return { request: now, changed: false };
    throw new DomainError('CONFLICT', 'The request changed at the same moment. Try again');
  }

  /** The request as it is now. NOT_FOUND if there is none. */
  current(requestId: string, tx?: Transaction): Promise<VersionedRequest> {
    return this.require(requestId, tx);
  }

  private async require(requestId: string, tx?: Transaction): Promise<VersionedRequest> {
    const request = await this.store.find(requestId, tx);
    if (!request) throw new DomainError('NOT_FOUND', 'Unknown request');
    return request;
  }
}

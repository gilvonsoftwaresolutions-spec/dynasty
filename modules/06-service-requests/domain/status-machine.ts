import type { EventName, RequestStatus } from '@dm/contracts';

/**
 * Every allowed status change. Anything not listed is refused.
 *
 * PROPOSED (docs/decisions/015-request-status.md): the requirements document was not available,
 * so these are only the moves the build guide's tasks need. Change this table, not the callers.
 */
export const TRANSITIONS: Readonly<Record<RequestStatus, readonly RequestStatus[]>> = {
  pending_payment: ['confirmed', 'cancelled', 'expired'],
  confirmed: ['assigned', 'cancelled', 'failed'],
  assigned: ['in_progress', 'cancelled', 'failed'],
  in_progress: ['completed', 'cancelled', 'failed'],
  completed: [],
  cancelled: [],
  expired: [],
  failed: [],
};

export const canMove = (from: RequestStatus, to: RequestStatus): boolean =>
  TRANSITIONS[from].includes(to);

/** The event of its own that a new status has. Every change also has request.status_changed. */
export const STATUS_EVENT: Partial<Record<RequestStatus, EventName>> = {
  confirmed: 'request.confirmed',
  cancelled: 'request.cancelled',
  completed: 'request.completed',
  expired: 'request.expired',
  failed: 'request.failed',
};

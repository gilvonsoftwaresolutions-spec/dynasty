import { DomainError, type ServiceType } from '@dm/contracts';
import type { RequestStatusService, StatusStore } from './status.js';

/** How long each service waits for payment. From the service settings of Module 05. */
export type PaymentWindows = () => Promise<{ serviceType: ServiceType; minutes: number }[]>;

/**
 * Expires every request whose payment window has passed, and returns how many. Safe to run on
 * several workers at once, and to run again.
 */
export async function expireUnpaid(
  store: StatusStore,
  statuses: RequestStatusService,
  windows: PaymentWindows,
): Promise<number> {
  let expired = 0;
  for (const { serviceType, minutes } of await windows()) {
    for (const { id } of await store.findUnpaid(serviceType, minutes)) {
      try {
        if ((await statuses.change({ requestId: id, to: 'expired' })).changed) expired++;
      } catch (error) {
        // Paid or cancelled a moment ago: leave it as it is.
        const lost =
          error instanceof DomainError && ['CONFLICT', 'INVALID_STATE'].includes(error.code);
        if (!lost) throw error;
      }
    }
  }
  return expired;
}

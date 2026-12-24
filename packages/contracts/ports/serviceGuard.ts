import type { ServiceType } from '../statuses.js';

// "Blocks new quotes and requests for inactive services" (task 37).
export interface ServiceGuard {
  /** Rejects with SERVICE_INACTIVE when the service is switched off. */
  assertActive(serviceType: ServiceType): Promise<void>;
}

import { DomainError } from '../errors.js';
import type { ServiceGuard } from '../ports/serviceGuard.js';
import { SERVICE_TYPES, type ServiceType } from '../statuses.js';

export class InMemoryServiceGuard implements ServiceGuard {
  private readonly active: Set<ServiceType>;

  /** Starts with every service active unless told otherwise. */
  constructor(active: readonly ServiceType[] = SERVICE_TYPES) {
    this.active = new Set(active);
  }

  setActive(serviceType: ServiceType, isActive: boolean): void {
    if (isActive) this.active.add(serviceType);
    else this.active.delete(serviceType);
  }

  async assertActive(serviceType: ServiceType): Promise<void> {
    if (!this.active.has(serviceType))
      throw new DomainError('SERVICE_INACTIVE', `${serviceType} is not available`);
  }
}

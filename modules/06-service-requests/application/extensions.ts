import type { ServiceExtension, ServiceExtensionRegistry, ServiceType } from '@dm/contracts';

/**
 * Task 47: where Modules 07, 08 and 09 attach their own details. Module 06 only calls the hooks,
 * so it never knows their tables. A service with no extension simply has no details.
 */
export class ServiceExtensions implements ServiceExtensionRegistry {
  private readonly extensions = new Map<ServiceType, ServiceExtension>();

  register(extension: ServiceExtension): void {
    if (this.extensions.has(extension.serviceType)) {
      throw new Error(`${extension.serviceType} already has an extension`);
    }
    this.extensions.set(extension.serviceType, extension);
  }

  get(serviceType: ServiceType): ServiceExtension | undefined {
    return this.extensions.get(serviceType);
  }
}

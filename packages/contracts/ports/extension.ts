import type { ServiceType } from '../statuses.js';

// "ServiceExtension registry so Modules 07, 08 and 09 attach their details without Module 06
// knowing their tables" (task 47). "create, read and cancel hooks" are from the guide; the
// context fields are PROPOSED.
/** The open database transaction of a create or cancel. PROPOSED. */
export interface ExtensionTransaction {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export interface ExtensionContext {
  requestId: string;
  customerId: string;
  /** Service-specific input from the customer, passed through untouched by Module 06. */
  input?: Record<string, unknown>;
  /**
   * Given to create and cancel: save through it, so that the details and the request change
   * together or not at all. Not given to read.
   */
  tx?: ExtensionTransaction;
}

export interface ServiceExtension {
  serviceType: ServiceType;
  onCreate(context: ExtensionContext): Promise<void>;
  /** Returns the service-specific details to show with the request. */
  onRead(context: ExtensionContext): Promise<Record<string, unknown>>;
  onCancel(context: ExtensionContext): Promise<void>;
}

export interface ServiceExtensionRegistry {
  /** Throws when the service type already has an extension. */
  register(extension: ServiceExtension): void;
  get(serviceType: ServiceType): ServiceExtension | undefined;
}

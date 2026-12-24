import type {
  ExtensionContext,
  ServiceExtension,
  ServiceExtensionRegistry,
} from '../ports/extension.js';
import type { ServiceType } from '../statuses.js';

export class InMemoryServiceExtensionRegistry implements ServiceExtensionRegistry {
  private readonly extensions = new Map<ServiceType, ServiceExtension>();

  register(extension: ServiceExtension): void {
    if (this.extensions.has(extension.serviceType))
      throw new Error(`${extension.serviceType} already has an extension`);
    this.extensions.set(extension.serviceType, extension);
  }

  get(serviceType: ServiceType): ServiceExtension | undefined {
    return this.extensions.get(serviceType);
  }
}

/** A fake extension that remembers every hook call, to prove create, read and cancel run. */
export class RecordingServiceExtension implements ServiceExtension {
  readonly calls: { hook: 'create' | 'read' | 'cancel'; context: ExtensionContext }[] = [];

  constructor(
    readonly serviceType: ServiceType,
    private readonly details: Record<string, unknown> = {},
  ) {}

  async onCreate(context: ExtensionContext): Promise<void> {
    this.calls.push({ hook: 'create', context });
  }

  async onRead(context: ExtensionContext): Promise<Record<string, unknown>> {
    this.calls.push({ hook: 'read', context });
    return this.details;
  }

  async onCancel(context: ExtensionContext): Promise<void> {
    this.calls.push({ hook: 'cancel', context });
  }
}

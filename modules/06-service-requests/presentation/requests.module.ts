import {
  DomainError,
  NoDiscountPromoValidator,
  type PromoValidator,
  type QuoteProvider,
  type RequestParties,
  type ServiceExtension,
} from '@dm/contracts';
import { createPool } from '@dm/platform';
import { Module, type DynamicModule } from '@nestjs/common';
import { ServiceExtensions } from '../application/extensions.js';
import type { RequestStore } from '../application/requests.js';
import { RequestsService } from '../application/requests.service.js';
import { RequestStatusService, type StatusStore } from '../application/status.js';
import { NO_PARTIES, RequestViews, type RequestReader } from '../application/views.js';
import { PgRequestReader } from '../infrastructure/pg-request-reader.js';
import { PgRequestStore } from '../infrastructure/pg-request-store.js';
import { PgStatusStore } from '../infrastructure/pg-status-store.js';
import {
  CALLER_RESOLVER,
  CustomerGuard,
  NOBODY_SIGNED_IN,
  type CallerResolver,
} from './customer.guard.js';
import { OpsGuard } from './ops.guard.js';
import { RequestsController } from './requests.controller.js';
import { ResolveController } from './resolve.controller.js';
import { ViewerGuard } from './viewer.guard.js';
import { ViewsController } from './views.controller.js';

/** Used until the real quote service (task 106): no quote exists, so nothing can be ordered. */
const NO_QUOTES: QuoteProvider = {
  getValidQuote: async () => {
    throw new DomainError('NOT_FOUND', 'Unknown quote');
  },
  markConsumed: async () => {},
};

export interface ServiceRequestsOptions {
  /** A PostgreSQL address, or a ready store (tests). */
  database: string | RequestStore;
  callers?: CallerResolver;
  /** Only needed when `database` is not an address (tests). */
  statuses?: StatusStore;
  quotes?: QuoteProvider;
  /** Only needed when `database` is not an address (tests). */
  reader?: RequestReader;
  /** Who serves a request. Nobody, until Modules 08 and 10 supply it. */
  parties?: RequestParties;
  /** Gives no discount until task 178. */
  promos?: PromoValidator;
  /** Modules 07, 08 and 09 may instead inject `ServiceExtensions` and register themselves. */
  extensions?: readonly ServiceExtension[];
}

@Module({})
export class ServiceRequestsModule {
  static register({
    database,
    callers = NOBODY_SIGNED_IN,
    quotes = NO_QUOTES,
    promos = new NoDiscountPromoValidator(),
    statuses,
    reader,
    parties = NO_PARTIES,
    extensions = [],
  }: ServiceRequestsOptions): DynamicModule {
    const registry = new ServiceExtensions();
    for (const extension of extensions) registry.register(extension);
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const store = typeof database === 'string' ? new PgRequestStore(pool!) : database;
    const statusStore = statuses ?? (pool && new PgStatusStore(pool));
    const requestReader = reader ?? (pool && new PgRequestReader(pool));
    return {
      module: ServiceRequestsModule,
      // Global, so that modules 07, 08 and 09 can create requests through the same service.
      global: true,
      controllers: [
        RequestsController,
        ...(requestReader ? [ViewsController] : []),
        ...(statusStore ? [ResolveController] : []),
      ],
      providers: [
        CustomerGuard,
        { provide: CALLER_RESOLVER, useValue: callers },
        { provide: ServiceExtensions, useValue: registry },
        {
          provide: RequestsService,
          useValue: new RequestsService(store, quotes, promos, registry),
        },
        ...(requestReader
          ? [
              ViewerGuard,
              {
                provide: RequestViews,
                useValue: new RequestViews(requestReader, parties, registry),
              },
            ]
          : []),
        ...(statusStore
          ? [
              OpsGuard,
              {
                provide: RequestStatusService,
                useValue: new RequestStatusService(statusStore, registry),
              },
            ]
          : []),
        // Closes this application's connections when it stops.
        { provide: 'M06_POOL_CLOSER', useValue: { onModuleDestroy: () => pool?.end() } },
      ],
      exports: [RequestsService, ServiceExtensions, ...(statusStore ? [RequestStatusService] : [])],
    };
  }
}

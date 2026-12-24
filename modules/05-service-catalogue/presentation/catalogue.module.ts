import { createPool } from '@dm/platform';
import { Module, type DynamicModule } from '@nestjs/common';
import type { CatalogueStore } from '../application/catalogue.js';
import { PgCatalogueStore } from '../infrastructure/pg-catalogue-store.js';
import {
  AdminGuard,
  CALLER_RESOLVER,
  NOBODY_SIGNED_IN,
  type CallerResolver,
} from './admin.guard.js';
import { CATALOGUE_STORE, ServicesController } from './services.controller.js';

export interface ServiceCatalogueOptions {
  /** A PostgreSQL address, or a ready store (tests). */
  database: string | CatalogueStore;
  callers?: CallerResolver;
}

@Module({})
export class ServiceCatalogueModule {
  static register({
    database,
    callers = NOBODY_SIGNED_IN,
  }: ServiceCatalogueOptions): DynamicModule {
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const store = typeof database === 'string' ? new PgCatalogueStore(pool!) : database;
    return {
      module: ServiceCatalogueModule,
      controllers: [ServicesController],
      providers: [
        AdminGuard,
        { provide: CALLER_RESOLVER, useValue: callers },
        { provide: CATALOGUE_STORE, useValue: store },
        // Closes this application's connections when it stops.
        { provide: 'M05_POOL_CLOSER', useValue: { onModuleDestroy: () => pool?.end() } },
      ],
    };
  }
}

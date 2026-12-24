import { createPool } from '@dm/platform';
import { Module, type DynamicModule } from '@nestjs/common';
import type { AuditSearch } from '../application/audit-search.js';
import { PgAuditSearch } from '../infrastructure/pg-audit-search.js';
import {
  AdminGuard,
  CALLER_RESOLVER,
  NOBODY_SIGNED_IN,
  type CallerResolver,
} from './admin.guard.js';
import { AUDIT_SEARCH, AuditController } from './audit.controller.js';

export interface AuditOptions {
  /** A PostgreSQL address, or a ready search (tests). */
  database: string | AuditSearch;
  callers?: CallerResolver;
}

@Module({})
export class AuditModule {
  static register({ database, callers = NOBODY_SIGNED_IN }: AuditOptions): DynamicModule {
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const search = typeof database === 'string' ? new PgAuditSearch(pool!) : database;
    return {
      module: AuditModule,
      controllers: [AuditController],
      providers: [
        AdminGuard,
        { provide: CALLER_RESOLVER, useValue: callers },
        { provide: AUDIT_SEARCH, useValue: search },
        // Closes this application's connections when it stops.
        { provide: 'M21_POOL_CLOSER', useValue: { onModuleDestroy: () => pool?.end() } },
      ],
    };
  }
}

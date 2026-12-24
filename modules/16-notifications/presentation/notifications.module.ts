import { createPool } from '@dm/platform';
import { Module, type DynamicModule } from '@nestjs/common';
import { TemplateService, type TemplateStore } from '../application/templates.js';
import { PgTemplateStore } from '../infrastructure/pg-template-store.js';
import {
  AdminGuard,
  CALLER_RESOLVER,
  NOBODY_SIGNED_IN,
  type CallerResolver,
} from './admin.guard.js';
import { TemplatesController } from './templates.controller.js';

export interface NotificationsOptions {
  /** A PostgreSQL address, or a ready store (tests). */
  database: string | TemplateStore;
  callers?: CallerResolver;
}

@Module({})
export class NotificationsModule {
  static register({ database, callers = NOBODY_SIGNED_IN }: NotificationsOptions): DynamicModule {
    const pool = typeof database === 'string' ? createPool(database) : undefined;
    const store = typeof database === 'string' ? new PgTemplateStore(pool!) : database;
    return {
      module: NotificationsModule,
      controllers: [TemplatesController],
      providers: [
        AdminGuard,
        { provide: CALLER_RESOLVER, useValue: callers },
        { provide: TemplateService, useValue: new TemplateService(store) },
        // Closes this application's connections when it stops.
        { provide: 'M16_POOL_CLOSER', useValue: { onModuleDestroy: () => pool?.end() } },
      ],
    };
  }
}

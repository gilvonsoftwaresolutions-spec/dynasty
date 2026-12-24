import { PageQueryPipe, toPage, ZodPipe, type PageParams } from '@dm/platform';
import { Controller, Get, Header, Inject, Query, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import type { AuditSearch } from '../application/audit-search.js';
import { AdminGuard } from './admin.guard.js';
import { auditSearchSchema } from './schemas.js';

export const AUDIT_SEARCH = Symbol('AUDIT_SEARCH');

@Controller('admin/audit')
@UseGuards(AdminGuard)
export class AuditController {
  constructor(@Inject(AUDIT_SEARCH) private readonly audit: AuditSearch) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async search(
    @Query(new ZodPipe(auditSearchSchema)) query: z.output<typeof auditSearchSchema>,
    @Query(new PageQueryPipe()) page: PageParams,
  ) {
    const { page: _page, pageSize: _pageSize, ...filter } = query;
    const { entries, total } = await this.audit.search(filter, page);
    return toPage(entries, total, page);
  }
}

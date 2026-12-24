import { PageQueryPipe, toPage, ZodPipe, type PageParams } from '@dm/platform';
import { Controller, Get, Inject, Param, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { RequestViews } from '../application/views.js';
import type { Caller } from './customer.guard.js';
import { ViewerGuard } from './viewer.guard.js';

const requestId = z.uuid('is not a valid request').toLowerCase();

@Controller('requests')
@UseGuards(ViewerGuard)
export class ViewsController {
  constructor(@Inject(RequestViews) private readonly views: RequestViews) {}

  /** Only `page` and `pageSize` are read: nothing sent can widen what the caller sees. */
  @Get()
  async list(@Query(new PageQueryPipe()) page: PageParams, @Req() req: { caller: Caller }) {
    const { requests, total } = await this.views.list(req.caller, page.pageSize, page.offset);
    return toPage(requests, total, page);
  }

  @Get(':id')
  detail(@Param('id', new ZodPipe(requestId)) id: string, @Req() req: { caller: Caller }) {
    return this.views.detail(id, req.caller);
  }
}

import { PageQueryPipe, type PageParams } from '@dm/platform';
import { Body, Controller, Get, Inject, Put, Query, Req, UseGuards } from '@nestjs/common';
import { TemplateService } from '../application/templates.js';
import { AdminGuard, type Caller } from './admin.guard.js';

@Controller('admin/notification-templates')
@UseGuards(AdminGuard)
export class TemplatesController {
  constructor(@Inject(TemplateService) private readonly templates: TemplateService) {}

  @Get()
  list(@Query() query: Record<string, unknown>, @Query(new PageQueryPipe()) page: PageParams) {
    return this.templates.list(query, page);
  }

  @Put()
  save(@Body() body: unknown, @Req() request: { caller: Caller }) {
    return this.templates.save(body, request.caller.userId);
  }
}

import { ZodPipe } from '@dm/platform';
import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { CatalogueStore } from '../application/catalogue.js';
import { AdminGuard } from './admin.guard.js';

export const CATALOGUE_STORE = Symbol('CATALOGUE_STORE');

/** The list takes no filters, so anything asked for is refused rather than silently ignored. */
const noQuery = z.strictObject({});

@Controller('admin/services')
@UseGuards(AdminGuard)
export class ServicesController {
  constructor(@Inject(CATALOGUE_STORE) private readonly catalogue: CatalogueStore) {}

  @Get()
  async list(@Query(new ZodPipe(noQuery)) _query: unknown) {
    return { data: await this.catalogue.list() };
  }
}

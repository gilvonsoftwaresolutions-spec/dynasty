import { Idempotent, ZodPipe } from '@dm/platform';
import { Body, Controller, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { RequestsService } from '../application/requests.service.js';
import { CustomerGuard, type Caller } from './customer.guard.js';

/**
 * Only the quote is read. Anything else sent, such as an amount or a customer, is dropped: the
 * price comes from the quote and the customer from the sign-in.
 */
const createSchema = z.object({ quoteId: z.uuid('is not a valid quote').toLowerCase() });

@Controller('requests')
@UseGuards(CustomerGuard)
export class RequestsController {
  constructor(@Inject(RequestsService) private readonly requests: RequestsService) {}

  @Post()
  @HttpCode(200)
  @Idempotent()
  async create(
    @Body(new ZodPipe(createSchema)) body: z.output<typeof createSchema>,
    @Req() req: { caller: Caller },
  ) {
    const { request } = await this.requests.create({
      customerId: req.caller.userId,
      quoteId: body.quoteId,
    });
    return { request };
  }
}

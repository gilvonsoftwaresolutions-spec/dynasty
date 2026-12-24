import { ZodPipe } from '@dm/platform';
import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { RequestStatusService } from '../application/status.js';
import type { Caller } from './customer.guard.js';
import { OpsGuard } from './ops.guard.js';

const requestId = z.uuid('is not a valid request').toLowerCase();

/**
 * PROPOSED: operations can end a request as cancelled or failed. Not as completed, which would
 * skip proof of delivery and create earnings.
 */
const resolveSchema = z.strictObject({
  outcome: z.enum(['cancelled', 'failed'], 'must be cancelled or failed'),
});

@Controller('admin/requests')
@UseGuards(OpsGuard)
export class ResolveController {
  private readonly logger = new Logger('Requests');

  constructor(@Inject(RequestStatusService) private readonly statuses: RequestStatusService) {}

  @Post(':id/resolve')
  @HttpCode(200)
  async resolve(
    @Param('id', new ZodPipe(requestId)) id: string,
    @Body(new ZodPipe(resolveSchema)) body: z.output<typeof resolveSchema>,
    @Req() req: { caller: Caller },
  ) {
    const { userId } = req.caller;
    const { request, changed } = await this.statuses.change({
      requestId: id,
      to: body.outcome,
      changedBy: userId,
    });
    if (changed) this.logger.log(`Request ${id} resolved as ${body.outcome} by user ${userId}`);
    return { request };
  }
}

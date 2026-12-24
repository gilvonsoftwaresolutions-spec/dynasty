import { DomainError } from '@dm/contracts';
import { ZodPipe } from '@dm/platform';
import { Body, Controller, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import type { AccountStatusStore } from '../application/account-status.js';
import type { AccountStatus } from '../domain/account-status.js';
import { PermissionGuard } from './permission.guard.js';
import { deactivateSchema, statusReasonSchema, userIdSchema } from './schemas.js';
import type { Caller } from './signed-in.guard.js';

export const ACCOUNT_STATUS = Symbol('ACCOUNT_STATUS');

function answer(id: string, status: AccountStatus | undefined) {
  if (!status) throw new DomainError('NOT_FOUND', 'Unknown user');
  return { user: { id, status } };
}

type UserId = z.output<typeof userIdSchema>;
type Reason = z.output<typeof statusReasonSchema>;

/** A repeat changes nothing and gets the same answer, so none needs an Idempotency-Key. */
@Controller()
@UseGuards(PermissionGuard)
export class AccountStatusController {
  constructor(@Inject(ACCOUNT_STATUS) private readonly accounts: AccountStatusStore) {}

  @Post('admin/users/:id/suspend')
  @HttpCode(200)
  async suspend(
    @Param(new ZodPipe(userIdSchema)) { id }: UserId,
    @Body(new ZodPipe(statusReasonSchema)) { reason }: Reason,
    @Req() request: { caller: Caller },
  ) {
    const actorId = request.caller.userId;
    return answer(id, await this.accounts.suspend({ userId: id, actorId, reason }));
  }

  @Post('admin/users/:id/reactivate')
  @HttpCode(200)
  async reactivate(
    @Param(new ZodPipe(userIdSchema)) { id }: UserId,
    @Body(new ZodPipe(statusReasonSchema)) { reason }: Reason,
    @Req() request: { caller: Caller },
  ) {
    const actorId = request.caller.userId;
    return answer(id, await this.accounts.reactivate({ userId: id, actorId, reason }));
  }

  /** Switches off the caller's own account. Staff can switch it on again (reactivate). */
  @Post('me/deactivate')
  @HttpCode(200)
  async deactivate(
    @Body(new ZodPipe(deactivateSchema)) _body: z.output<typeof deactivateSchema>,
    @Req() request: { caller: Caller },
  ) {
    const { userId } = request.caller;
    return answer(userId, await this.accounts.deactivate(userId));
  }
}

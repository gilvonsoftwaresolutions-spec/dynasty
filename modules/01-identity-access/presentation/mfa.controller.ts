import { DomainError } from '@dm/contracts';
import { ZodPipe } from '@dm/platform';
import { Body, Controller, Header, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { MfaService } from '../application/mfa.service.js';
import { PermissionGuard } from './permission.guard.js';
import { mfaEnrolSchema, mfaVerifySchema } from './schemas.js';
import type { Caller } from './signed-in.guard.js';

const sessionOf = ({ userId, sessionId }: Caller) => {
  if (!sessionId) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
  return { userId, sessionId };
};

/**
 * Staff only (see the permissions). Neither is `@Idempotent()`, which would have to keep the
 * secret and the recovery codes: a repeat is already answered without creating anything.
 */
@Controller('auth')
@UseGuards(PermissionGuard)
export class MfaController {
  constructor(@Inject(MfaService) private readonly mfa: MfaService) {}

  @Post('mfa/enrol')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  enrol(
    @Body(new ZodPipe(mfaEnrolSchema)) _body: z.output<typeof mfaEnrolSchema>,
    @Req() request: { caller: Caller },
  ) {
    return this.mfa.enrol(sessionOf(request.caller));
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  verify(
    @Body(new ZodPipe(mfaVerifySchema)) body: z.output<typeof mfaVerifySchema>,
    @Req() request: { caller: Caller },
  ) {
    return this.mfa.verify(sessionOf(request.caller), body.code);
  }
}

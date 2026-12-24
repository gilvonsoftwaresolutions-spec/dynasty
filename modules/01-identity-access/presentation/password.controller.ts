import { RateLimit, ZodPipe } from '@dm/platform';
import { Body, Controller, Header, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { PASSWORDS, PasswordService } from '../application/password.service.js';
import { changePasswordSchema, forgotPasswordSchema, resetPasswordSchema } from './schemas.js';
import { SignedInGuard, type Caller } from './signed-in.guard.js';

/**
 * Forgot and reset are public: knowing the code that was sent is the proof. Not `@Idempotent()`,
 * which would store a fingerprint of a body holding a password. A repeat changes nothing anyway:
 * a code works once, and after a change the current password is no longer right.
 */
@Controller('auth/password')
export class PasswordController {
  constructor(@Inject(PASSWORDS) private readonly passwords: PasswordService) {}

  /** The same PROPOSED limit per network address as the other addresses that send a code. */
  @Post('forgot')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 20, windowSeconds: 3600 })
  async forgot(
    @Body(new ZodPipe(forgotPasswordSchema)) body: z.output<typeof forgotPasswordSchema>,
  ) {
    await this.passwords.request(body.email ?? body.phone!);
    return { message: 'If an account uses this email or phone number, a code is on its way' };
  }

  @Post('reset')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async reset(@Body(new ZodPipe(resetPasswordSchema)) body: z.output<typeof resetPasswordSchema>) {
    await this.passwords.reset(body.email ?? body.phone!, body.code, body.password);
    return { reset: true };
  }

  @Post('change')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SignedInGuard)
  async change(
    @Body(new ZodPipe(changePasswordSchema)) body: z.output<typeof changePasswordSchema>,
    @Req() request: { caller: Caller },
  ) {
    await this.passwords.change(request.caller, body.currentPassword, body.newPassword);
    return { changed: true };
  }
}

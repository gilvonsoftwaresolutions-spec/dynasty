import { ZodPipe } from '@dm/platform';
import { Body, Controller, Header, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { SessionService } from '../application/sessions.js';
import { logoutSchema, refreshSchema } from './schemas.js';
import { SignedInGuard, type Caller } from './signed-in.guard.js';

/**
 * Refresh is public: the refresh token is the proof. It is not `@Idempotent()`, which would have
 * to keep the new tokens. Sending a token twice is exactly what ends the session.
 */
@Controller('auth')
export class SessionController {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {}

  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  refresh(@Body(new ZodPipe(refreshSchema)) body: z.output<typeof refreshSchema>) {
    return this.sessions.refresh(body.refreshToken);
  }

  /** Ends the session of the access token. The body the apps send is checked but not needed. */
  @Post('logout')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(SignedInGuard)
  async logout(
    @Body(new ZodPipe(logoutSchema)) _body: z.output<typeof logoutSchema>,
    @Req() request: { caller: Caller },
  ) {
    const { userId, sessionId } = request.caller;
    if (sessionId) await this.sessions.logout({ userId, sessionId });
    return { loggedOut: true };
  }
}

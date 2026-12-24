import { RateLimit, ZodPipe } from '@dm/platform';
import { Body, Controller, Header, HttpCode, Inject, Post } from '@nestjs/common';
import type { z } from 'zod';
import {
  CodeVerificationService,
  EMAIL_VERIFICATION,
  PHONE_VERIFICATION,
} from '../application/code-verification.js';
import {
  phoneOtpSchema,
  verifyEmailRequestSchema,
  verifyEmailSchema,
  verifyPhoneSchema,
} from './schemas.js';

// All these addresses are public: there are no sign-in tokens until task 5, and knowing the code
// that was sent is the proof. Not `@Idempotent()`: a code works once, and asking is limited.

/** PROPOSED limit per network address for asking. RATE_LIMIT_ROUTES overrides it. */
const ASKING = { limit: 20, windowSeconds: 3600 };

@Controller('auth/email')
export class EmailVerificationController {
  constructor(@Inject(EMAIL_VERIFICATION) private readonly verification: CodeVerificationService) {}

  /** Also used to resend. The limit per account is in the store and answers like a success. */
  @Post('verify-request')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit(ASKING)
  async request(
    @Body(new ZodPipe(verifyEmailRequestSchema)) body: z.output<typeof verifyEmailRequestSchema>,
  ) {
    await this.verification.request(body.email);
    return { message: 'If this email needs confirming, a code is on its way' };
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verify(@Body(new ZodPipe(verifyEmailSchema)) body: z.output<typeof verifyEmailSchema>) {
    await this.verification.verify(body.email, body.code);
    return { verified: true };
  }
}

@Controller('auth/phone')
export class PhoneVerificationController {
  constructor(@Inject(PHONE_VERIFICATION) private readonly verification: CodeVerificationService) {}

  /** Also used to resend. The limit per account is in the store and answers like a success. */
  @Post('otp')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit(ASKING)
  async request(@Body(new ZodPipe(phoneOtpSchema)) body: z.output<typeof phoneOtpSchema>) {
    await this.verification.request(body.phone);
    return { message: 'If this number needs confirming, a code is on its way' };
  }

  @Post('verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async verify(@Body(new ZodPipe(verifyPhoneSchema)) body: z.output<typeof verifyPhoneSchema>) {
    await this.verification.verify(body.phone, body.code);
    return { verified: true };
  }
}

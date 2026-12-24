import { Idempotent, IdempotencyTx, ZodPipe, type Transaction } from '@dm/platform';
import { Body, Controller, Header, Headers, HttpCode, Inject, Ip, Post } from '@nestjs/common';
import type { z } from 'zod';
import { AuthService } from '../application/auth.service.js';
import { loginSchema, registerSchema } from './schemas.js';

/**
 * Both addresses are public. Register holds a password, so its stored fingerprint is a slow one.
 * Login is not `@Idempotent()`: that would have to keep the sign-in tokens.
 */
@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('register')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Idempotent({ slowFingerprint: true })
  async register(
    @Body(new ZodPipe(registerSchema)) body: z.output<typeof registerSchema>,
    @IdempotencyTx() tx: Transaction | undefined,
  ) {
    const { accountType, email = null, phone = null, password } = body;
    return { user: await this.auth.register({ accountType, email, phone, password }, tx) };
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async login(
    @Body(new ZodPipe(loginSchema)) body: z.output<typeof loginSchema>,
    @Ip() ip: string | undefined,
    @Headers('user-agent') userAgent: string | undefined,
  ) {
    const { user, tokens } = await this.auth.login({
      identifier: body.email !== undefined ? { email: body.email } : { phone: body.phone! },
      password: body.password,
      ipAddress: ip ?? null,
      userAgent: userAgent?.replaceAll('\0', '').slice(0, 500) ?? null,
    });
    return { user, ...tokens };
  }
}

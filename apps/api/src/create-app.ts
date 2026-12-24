import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  applyApiConventions,
  applyRequestProtection,
  type Alerter,
  type AppConfig,
} from '@dm/platform';
import { PermissionGuard } from '@dm/m01-identity-access';
import type { CallerResolver } from '@dm/m16-notifications';
import { AppModule } from './app.module.js';

export async function createApp(
  config: AppConfig,
  alerter?: Alerter,
  /** Who is calling. Left out: taken from the access token. */
  callers?: CallerResolver,
  /** Quote and promo services. Left out until tasks 106 and 178 build them. */
  requests?: Parameters<typeof AppModule.register>[2],
  /** A fake for tests. Left out: taken from the email settings. */
  email?: Parameters<typeof AppModule.register>[3],
  sms?: Parameters<typeof AppModule.register>[4],
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(config, callers, requests, email, sms));
  applyApiConventions(app, alerter);
  applyRequestProtection(app);
  // After the rate limit, before every module's own checks.
  app.useGlobalGuards(app.get(PermissionGuard));
  // On servers the API is reached only through one proxy, which passes on the caller's address.
  if (config.APP_ENV === 'staging' || config.APP_ENV === 'production') {
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
  }
  app.enableCors({
    origin: config.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'Retry-After', 'Idempotent-Replayed'],
  });
  app.enableShutdownHooks();
  return app;
}

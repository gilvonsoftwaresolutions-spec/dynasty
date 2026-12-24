import { ServiceCatalogueModule } from '@dm/m05-service-catalogue';
import { ServiceRequestsModule, type ServiceRequestsOptions } from '@dm/m06-service-requests';
import { createSignIn, IdentityModule } from '@dm/m01-identity-access';
import {
  createEmailSender,
  createSmsSender,
  NotificationsModule,
  type CallerResolver,
} from '@dm/m16-notifications';
import { AuditModule } from '@dm/m21-reporting-audit';
import { FilesModule, ProtectionModule, type AppConfig } from '@dm/platform';
import type { EmailSender, SmsSender } from '@dm/contracts';
import { Logger, Module, type DynamicModule } from '@nestjs/common';
import { HealthController } from './health.controller.js';

/** The real email sender, when the settings are there. */
function emailFrom(config: AppConfig): EmailSender | undefined {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, EMAIL_FROM } = config;
  // The settings are all set or all empty (checked when they are read).
  if (!SMTP_HOST) {
    Logger.warn('Email is not set up, so no email will be sent', 'Bootstrap');
    return undefined;
  }
  return createEmailSender({
    host: SMTP_HOST,
    port: SMTP_PORT!,
    user: SMTP_USER!,
    password: SMTP_PASSWORD!,
    from: EMAIL_FROM!,
  });
}

/** The real SMS sender, when the settings are there. */
function smsFrom(config: AppConfig): SmsSender | undefined {
  const { SMS_USERNAME, SMS_API_KEY, SMS_SENDER_ID } = config;
  if (!SMS_USERNAME) {
    Logger.warn('SMS is not set up, so no SMS will be sent', 'Bootstrap');
    return undefined;
  }
  return createSmsSender({
    username: SMS_USERNAME,
    apiKey: SMS_API_KEY!,
    ...(SMS_SENDER_ID && { senderId: SMS_SENDER_ID }),
  });
}

@Module({})
export class AppModule {
  static register(
    config: AppConfig,
    callers?: CallerResolver,
    requests?: Pick<ServiceRequestsOptions, 'quotes' | 'promos' | 'parties'>,
    email: EmailSender | undefined = emailFrom(config),
    sms: SmsSender | undefined = smsFrom(config),
  ): DynamicModule {
    const onServer = config.APP_ENV === 'staging' || config.APP_ENV === 'production';
    // Only the API signs tokens and checks codes, so only it needs these (the worker does not).
    const { AUTH_TOKEN_SECRET: signingKey, MFA_SECRET_KEY: mfaKey } = config;
    const missing = [!signingKey && 'AUTH_TOKEN_SECRET', !mfaKey && 'MFA_SECRET_KEY'].filter(
      Boolean,
    );
    if (onServer && missing.length) {
      throw new Error(`Missing or invalid settings: ${missing.join(', ')}. See .env.example.`);
    }
    const signIn = createSignIn({
      database: config.DATABASE_URL,
      ...(signingKey && { secret: signingKey }),
    });
    // Tests can say who is calling. Otherwise it comes from the access token.
    const who = callers ?? signIn.callers;
    return {
      module: AppModule,
      controllers: [HealthController],
      imports: [
        ProtectionModule.register({
          databaseUrl: config.DATABASE_URL,
          redisUrl: config.REDIS_URL,
          limits: {
            ...(config.RATE_LIMIT_DEFAULT && { default: config.RATE_LIMIT_DEFAULT }),
            routes: config.RATE_LIMIT_ROUTES ?? {},
          },
        }),
        FilesModule.register({
          database: config.DATABASE_URL,
          ...(config.FILES_DIR && { directory: config.FILES_DIR }),
          ...(config.FILE_URL_SECRET && { signingKey: config.FILE_URL_SECRET }),
          callers: who,
        }),
        IdentityModule.register({
          database: config.DATABASE_URL,
          ...(email && { email }),
          ...(sms && { sms }),
          ...(mfaKey && { mfaKey }),
          signIn,
          callers: who,
        }),
        ServiceCatalogueModule.register({
          database: config.DATABASE_URL,
          callers: who,
        }),
        ServiceRequestsModule.register({
          database: config.DATABASE_URL,
          callers: who,
          ...requests,
        }),
        NotificationsModule.register({
          database: config.DATABASE_URL,
          callers: who,
        }),
        AuditModule.register({
          database: config.DATABASE_URL,
          callers: who,
        }),
      ],
    };
  }
}

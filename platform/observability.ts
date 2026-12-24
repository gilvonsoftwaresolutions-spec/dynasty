// Module 22 (task 223): switches on masked logging and crash alerts for one process.
import { Logger } from '@nestjs/common';
import { createAlerter, type Alerter } from './alerts.js';
import type { AppConfig } from './config.js';
import { JsonLogger } from './logger.js';

export function alerterFor(service: string, config: AppConfig): Alerter {
  return createAlerter({
    service,
    environment: config.APP_ENV,
    webhookUrl: config.ALERT_WEBHOOK_URL,
  });
}

/** Call first in `main.ts`, before the application is created. */
export function setupObservability(service: string, config: AppConfig): Alerter {
  Logger.overrideLogger(new JsonLogger(service, config.APP_ENV === 'development'));
  const alerter = alerterFor(service, config);
  const live = config.APP_ENV === 'staging' || config.APP_ENV === 'production';
  if (live && !config.ALERT_WEBHOOK_URL) {
    new Logger('Alert').warn('ALERT_WEBHOOK_URL is not set: nobody will be told about failures');
  }

  const crashed = (error: unknown) => {
    new Logger('Crash').error('The process crashed', error);
    const name = error instanceof Error ? error.name : typeof error;
    // Restarting is the host's job. Carrying on after an unknown failure is not safe.
    void alerter.send('crash', 'The process crashed', { error: name }).finally(() => {
      process.exit(1);
    });
  };
  process.on('uncaughtException', crashed);
  process.on('unhandledRejection', crashed);
  return alerter;
}

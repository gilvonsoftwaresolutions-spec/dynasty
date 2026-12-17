import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';

/** Keeps the worker running until real background jobs are added. */
@Injectable()
export class HeartbeatService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(HeartbeatService.name);
  private timer?: NodeJS.Timeout;

  onModuleInit(): void {
    this.logger.log('Worker started (no jobs yet)');
    this.timer = setInterval(() => this.logger.debug('alive'), 60_000);
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
  }
}

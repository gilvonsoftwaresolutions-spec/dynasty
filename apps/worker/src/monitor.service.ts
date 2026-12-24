import { Injectable, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { alerterFor, createSystemChecks, loadConfig, Monitor } from '@dm/platform';

/** Checks the system every minute and alerts the team (task 223). */
@Injectable()
export class MonitorService implements OnModuleInit, OnApplicationShutdown {
  private close?: () => Promise<void>;

  onModuleInit(): void {
    const config = loadConfig();
    const system = createSystemChecks(config);
    const monitor = new Monitor(system.checks, alerterFor('worker', config));
    monitor.start();
    this.close = async () => {
      monitor.stop();
      await system.close();
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close?.();
  }
}

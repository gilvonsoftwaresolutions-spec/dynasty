import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import {
  createEventQueue,
  createEventWorker,
  createPool,
  loadConfig,
  OutboxDispatcher,
} from '@dm/platform';
import { createConsumers } from './consumers.js';

/** Runs the outbox dispatcher, the event consumers (task 220) and the modules' timed work. */
@Injectable()
export class EventsService implements OnModuleInit, OnApplicationShutdown {
  private close?: () => Promise<void>;

  onModuleInit(): void {
    const config = loadConfig();
    const pool = createPool(config.DATABASE_URL);
    const queue = createEventQueue(config.REDIS_URL);
    const modules = createConsumers(config.DATABASE_URL);
    const consumer = createEventWorker(config.REDIS_URL, pool, modules.consumers);
    const dispatcher = new OutboxDispatcher(pool, (events) => queue.publish(events));
    dispatcher.start();
    modules.start();
    new Logger(EventsService.name).log('Publishing and consuming events');

    this.close = async () => {
      await dispatcher.stop();
      await consumer.close();
      await modules.close();
      await queue.close();
      await pool.end();
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close?.();
  }
}

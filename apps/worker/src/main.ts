import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadConfig } from '@dm/platform';
import { WorkerModule } from './worker.module.js';

loadConfig();
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();

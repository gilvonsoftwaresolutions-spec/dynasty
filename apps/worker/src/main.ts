import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { loadConfig, setupObservability } from '@dm/platform';
import { WorkerModule } from './worker.module.js';

setupObservability('worker', loadConfig());
const app = await NestFactory.createApplicationContext(WorkerModule);
app.enableShutdownHooks();

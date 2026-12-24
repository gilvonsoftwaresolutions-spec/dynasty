import { Module } from '@nestjs/common';
import { EventsService } from './events.service.js';
import { MonitorService } from './monitor.service.js';
import { HeartbeatService } from './heartbeat.service.js';

@Module({ providers: [HeartbeatService, EventsService, MonitorService] })
export class WorkerModule {}

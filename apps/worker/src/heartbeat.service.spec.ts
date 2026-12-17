import { HeartbeatService } from './heartbeat.service.js';

describe('HeartbeatService', () => {
  it('starts and stops', () => {
    const service = new HeartbeatService();
    expect(() => {
      service.onModuleInit();
      service.onApplicationShutdown();
    }).not.toThrow();
  });
});

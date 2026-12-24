import { RateLimit } from '@dm/platform';
import { Controller, Get } from '@nestjs/common';
import type { HealthResponse } from '@dm/contracts';

@Controller('health')
@RateLimit(false) // Asked constantly by the server and the monitor.
export class HealthController {
  @Get()
  check(): HealthResponse {
    return { status: 'ok' };
  }
}

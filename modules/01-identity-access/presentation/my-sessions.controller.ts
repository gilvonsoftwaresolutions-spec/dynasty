import { DomainError } from '@dm/contracts';
import { PageQueryPipe, toPage, ZodPipe, type PageParams } from '@dm/platform';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { z } from 'zod';
import type { AccountSessionStore, DeviceStore } from '../application/devices.js';
import type { SessionRef } from '../application/sessions.js';
import { PermissionGuard } from './permission.guard.js';
import { deviceSchema, endSessionsSchema, sessionListSchema } from './schemas.js';
import type { Caller } from './signed-in.guard.js';

export const ACCOUNT_SESSIONS = Symbol('ACCOUNT_SESSIONS');
export const DEVICE_STORE = Symbol('DEVICE_STORE');

/** Sessions and devices belong to a sign-in, so a caller without one cannot use them. */
function sessionOf({ userId, sessionId }: Caller): SessionRef {
  if (!sessionId) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
  return { userId, sessionId };
}

@Controller('me')
@UseGuards(PermissionGuard)
export class MySessionsController {
  constructor(
    @Inject(ACCOUNT_SESSIONS) private readonly sessions: AccountSessionStore,
    @Inject(DEVICE_STORE) private readonly devices: DeviceStore,
  ) {}

  @Get('sessions')
  @Header('Cache-Control', 'no-store')
  async list(
    @Query(new ZodPipe(sessionListSchema)) _known: unknown,
    @Query(new PageQueryPipe()) page: PageParams,
    @Req() request: { caller: Caller },
  ) {
    const { userId, sessionId } = sessionOf(request.caller);
    const { sessions, total } = await this.sessions.list(userId, page);
    const data = sessions.map((session) => ({ ...session, current: session.id === sessionId }));
    return toPage(data, total, page);
  }

  /** `?sessionId=` ends one (it may be this one). `?others=true` ends all except this one. */
  @Delete('sessions')
  async end(
    @Query(new ZodPipe(endSessionsSchema)) query: z.output<typeof endSessionsSchema>,
    @Req() request: { caller: Caller },
  ) {
    const current = sessionOf(request.caller);
    if (query.sessionId === undefined) return { ended: await this.sessions.endOthers(current) };
    const target = { userId: current.userId, sessionId: query.sessionId };
    const ended = await this.sessions.end(target);
    if (ended === undefined) throw new DomainError('NOT_FOUND', 'Unknown session');
    return { ended };
  }

  /** Sending it again changes nothing, so it needs no Idempotency-Key. */
  @Put('devices')
  async register(
    @Body(new ZodPipe(deviceSchema)) body: z.output<typeof deviceSchema>,
    @Req() request: { caller: Caller },
  ) {
    await this.devices.register(sessionOf(request.caller), body.token);
    return { registered: true };
  }
}

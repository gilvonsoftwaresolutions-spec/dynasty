import { DomainError } from '@dm/contracts';
import { Controller, Get, Header, Inject, Req, UseGuards } from '@nestjs/common';
import type { AccessStore } from '../application/access.js';
import { ACCESS_STORE, PermissionGuard } from './permission.guard.js';
import type { Caller } from './signed-in.guard.js';

@Controller('me')
@UseGuards(PermissionGuard)
export class MeController {
  constructor(@Inject(ACCESS_STORE) private readonly access: AccessStore) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async me(@Req() request: { caller: Caller }) {
    const { userId, roles } = request.caller;
    const profile = await this.access.profile(userId, roles);
    if (!profile) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    return profile;
  }
}

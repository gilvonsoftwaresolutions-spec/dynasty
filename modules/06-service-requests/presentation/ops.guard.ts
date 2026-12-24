import { DomainError } from '@dm/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { CALLER_RESOLVER, type Caller, type CallerResolver } from './customer.guard.js';

/** Operations staff only. */
@Injectable()
export class OpsGuard implements CanActivate {
  constructor(@Inject(CALLER_RESOLVER) private readonly callers: CallerResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ caller?: Caller }>();
    const caller = await this.callers.resolve(request);
    if (!caller) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    if (!caller.roles.includes('ops')) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this');
    }
    request.caller = caller;
    return true;
  }
}

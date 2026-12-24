import { DomainError, type Role } from '@dm/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';

export interface Caller {
  userId: string;
  roles: readonly Role[];
}

/**
 * Says who is calling, from a verified sign-in. Sign-in (task 5) and permissions (task 6) are not
 * built yet, so they will supply the real one. It must include the staff second factor (task 8).
 */
export interface CallerResolver {
  resolve(request: unknown): Promise<Caller | null>;
}

export const CALLER_RESOLVER = Symbol('CALLER_RESOLVER');

/** Used until then: nobody is signed in, so every admin request is refused. */
export const NOBODY_SIGNED_IN: CallerResolver = { resolve: async () => null };

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(CALLER_RESOLVER) private readonly callers: CallerResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ caller?: Caller }>();
    const caller = await this.callers.resolve(request);
    if (!caller) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    if (!caller.roles.includes('admin')) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this');
    }
    request.caller = caller;
    return true;
  }
}

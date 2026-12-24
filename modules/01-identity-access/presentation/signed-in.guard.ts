import { DomainError, type Role } from '@dm/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';

export interface Caller {
  userId: string;
  roles: readonly Role[];
  /** The refresh token family of this sign-in. Without it, no session can be kept signed in. */
  sessionId?: string;
}

/** Says who is calling, from a verified sign-in. The real one is made by `createSignIn`. */
export interface CallerResolver {
  resolve(request: unknown): Promise<Caller | null>;
}

export const CALLER_RESOLVER = Symbol('CALLER_RESOLVER');

/** Used when there is no sign-in: every request is refused. */
export const NOBODY_SIGNED_IN: CallerResolver = { resolve: async () => null };

/** Any signed-in user, whatever the role. */
@Injectable()
export class SignedInGuard implements CanActivate {
  constructor(@Inject(CALLER_RESOLVER) private readonly callers: CallerResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ caller?: Caller }>();
    const caller = await this.callers.resolve(request);
    if (!caller) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    request.caller = caller;
    return true;
  }
}

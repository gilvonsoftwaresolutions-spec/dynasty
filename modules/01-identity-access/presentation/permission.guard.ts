import { DomainError } from '@dm/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import type { AccessStore } from '../application/access.js';
import { isAdminAddress, permissionFor } from '../domain/permissions.js';
import { CALLER_RESOLVER, type Caller, type CallerResolver } from './signed-in.guard.js';

export const ACCESS_STORE = Symbol('ACCESS_STORE');

/**
 * The permission check of every module. The application switches it on for all addresses, so a
 * module names nothing: the registered route is looked up in the list of permissions. Addresses
 * that are not in the list are left alone (public ones, callbacks), except admin addresses.
 *
 * It answers "may this role use this address?". Whether a record belongs to the caller is still
 * for the module that owns the record to check.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    @Inject(CALLER_RESOLVER) private readonly callers: CallerResolver,
    @Inject(ACCESS_STORE) private readonly access: AccessStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      method: string;
      route: { path: string };
      caller?: Caller;
      /** Set once allowed, so that a second use of the guard does not ask again. */
      permitted?: boolean;
    }>();
    const permission = permissionFor(request.method, request.route.path);
    if (request.permitted || (!permission && !isAdminAddress(request.route.path))) return true;

    const caller = await this.callers.resolve(request);
    if (!caller) throw new DomainError('NOT_SIGNED_IN', 'Please sign in');
    if (!permission || !(await this.access.isGranted(permission, caller.roles))) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this');
    }
    request.caller = caller;
    request.permitted = true;
    return true;
  }
}

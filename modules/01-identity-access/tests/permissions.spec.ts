import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import openapi from '../../../packages/contracts/openapi.json' with { type: 'json' };
import type { AccessStore } from '../application/access.js';
import { isAdminAddress, permissionFor, PERMISSIONS } from '../domain/permissions.js';
import { PermissionGuard } from '../presentation/permission.guard.js';

// The matrix itself (which role holds what) is tested against the database in
// apps/api/test/rbac.int-spec.ts.

type Operation = { operationId: string; 'x-roles'?: string[] };

describe('the list of permissions', () => {
  it('has exactly the addresses for which the contract names roles', () => {
    const named = Object.entries(openapi.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, Operation>)
        .filter(([, o]) => o['x-roles'] && o['x-roles'].join() !== 'public')
        .map(([method, o]) => [o.operationId, [method.toUpperCase(), path.replace('/api/v1', '')]]),
    );
    expect(PERMISSIONS).toEqual(Object.fromEntries(named));
  });

  it('finds the permission of a registered route', () => {
    expect(permissionFor('GET', '/api/v1/me')).toBe('getMe');
    expect(permissionFor('GET', '/me/')).toBe('getMe');
    // HEAD runs the GET handler.
    expect(permissionFor('HEAD', '/api/v1/admin/staff')).toBe('getAdminStaff');
    // Whatever the controller calls the parameter.
    expect(permissionFor('POST', '/api/v1/admin/requests/:requestId/resolve')).toBe(
      permissionFor('POST', '/admin/requests/{id}/resolve'),
    );
    expect(permissionFor('POST', '/api/v1/admin/requests/:id/resolve')).toBeDefined();
    expect(permissionFor('GET', '/api/v1/health')).toBeUndefined();
    expect(permissionFor('POST', '/api/v1/auth/login')).toBeUndefined();
  });

  it('knows an admin address', () => {
    expect(isAdminAddress('/api/v1/admin/anything')).toBe(true);
    expect(isAdminAddress('/api/v1/me')).toBe(false);
  });
});

describe('PermissionGuard', () => {
  const access = (granted: boolean): AccessStore => ({
    isGranted: async () => granted,
    profile: async () => undefined,
    listRoles: async () => [],
  });
  const call = (path: string, signedIn: boolean, granted: boolean) => {
    const guard = new PermissionGuard(
      { resolve: async () => (signedIn ? { userId: 'u', roles: ['admin'] } : null) },
      access(granted),
    );
    const request = { method: 'GET', route: { path } };
    return guard.canActivate({
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext);
  };

  it('leaves an address without a permission alone, without asking who calls', async () => {
    await expect(call('/api/v1/health', false, false)).resolves.toBe(true);
  });

  it('refuses a stranger, then a caller without the permission', async () => {
    await expect(call('/api/v1/me', false, true)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    await expect(call('/api/v1/me', true, false)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('/api/v1/me', true, true)).resolves.toBe(true);
  });

  it('refuses an admin address that is not in the list, whoever asks', async () => {
    await expect(call('/api/v1/admin/not-listed', true, true)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

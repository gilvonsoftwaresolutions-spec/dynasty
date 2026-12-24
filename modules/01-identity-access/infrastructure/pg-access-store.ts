import type { Role } from '@dm/contracts';
import type { inTransaction } from '@dm/platform';
import type { AccessStore, Profile, RoleDescription } from '../application/access.js';
import type { PermissionCode } from '../domain/permissions.js';

type Pool = Parameters<typeof inTransaction>[0];

export class PgAccessStore implements AccessStore {
  constructor(private readonly pool: Pool) {}

  async isGranted(permission: PermissionCode, roles: readonly Role[]): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1 FROM permissions p
        WHERE p.code = $1 AND (p.any_signed_in OR EXISTS (
          SELECT 1 FROM role_permissions g
           WHERE g.permission_code = p.code AND g.role_code = ANY($2::text[])))`,
      [permission, roles],
    );
    return rows.length > 0;
  }

  async profile(userId: string, roles: readonly Role[]): Promise<Profile | undefined> {
    const { rows } = await this.pool.query(
      `SELECT u.id, u.account_type, u.email, u.phone, ARRAY(
                SELECT p.code FROM permissions p
                 WHERE p.any_signed_in OR EXISTS (
                   SELECT 1 FROM role_permissions g
                    WHERE g.permission_code = p.code AND g.role_code = ANY($2::text[]))
                 ORDER BY p.code) AS permissions
         FROM users u WHERE u.id = $1`,
      [userId, roles],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      id: row['id'] as string,
      accountType: row['account_type'] as Role,
      email: row['email'] as string | null,
      phone: row['phone'] as string | null,
      roles,
      permissions: row['permissions'] as string[],
    };
  }

  async listRoles(): Promise<RoleDescription[]> {
    const { rows } = await this.pool.query(
      `SELECT r.code, r.is_staff, ARRAY(
                SELECT g.permission_code FROM role_permissions g
                 WHERE g.role_code = r.code ORDER BY g.permission_code) AS permissions
         FROM roles r ORDER BY r.is_staff DESC, r.code`,
    );
    return rows.map((row) => ({
      code: row['code'] as Role,
      isStaff: row['is_staff'] as boolean,
      permissions: row['permissions'] as string[],
    }));
  }
}

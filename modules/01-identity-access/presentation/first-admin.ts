import { createPool, inTransaction } from '@dm/platform';
import { inRoleOrder } from '../application/staff.js';
import { PgStaffStore } from '../infrastructure/pg-staff-store.js';
import { ScryptPasswordHasher } from '../infrastructure/scrypt-password-hasher.js';
import { firstAdminSchema } from './schemas.js';

/** Any number, the same for every run, so that two runs at once cannot both make an admin. */
const LOCK = 727301;

/**
 * Invitations need an admin, so the first one is made on the server. Does nothing if an active
 * account already holds the admin role.
 */
export async function createFirstAdmin(
  databaseUrl: string,
  input: { email?: string | undefined; phone?: string | undefined; password: string },
): Promise<'created' | 'admin_exists'> {
  const { email = null, phone = null, password } = firstAdminSchema.parse(input);
  const pool = createPool(databaseUrl);
  try {
    const passwordHash = await new ScryptPasswordHasher().hash(password);
    const store = new PgStaffStore(pool);
    return await inTransaction(pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
      const { rows } = await tx.query(
        `SELECT 1 FROM user_roles r JOIN users u ON u.id = r.user_id
          WHERE r.role_code = 'admin' AND r.revoked_at IS NULL AND u.status = 'active' LIMIT 1`,
      );
      if (rows.length) return 'admin_exists';
      const roles = inRoleOrder(['admin']);
      await store.create({ email, phone, roles, passwordHash, invitedBy: null }, tx);
      return 'created';
    });
  } finally {
    await pool.end();
  }
}

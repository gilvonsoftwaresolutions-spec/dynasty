import { randomUUID } from 'node:crypto';
import { createEnvelope, DomainError, STAFF_ROLES } from '@dm/contracts';
import { inTransaction, publishEvent, type PageParams, type Transaction } from '@dm/platform';
import {
  inRoleOrder,
  type NewStaff,
  type StaffMember,
  type StaffRole,
} from '../application/staff.js';
import type { StaffStore } from '../application/staff.js';

type Pool = Parameters<typeof inTransaction>[0];

const UNIQUE_VIOLATION = '23505';
const TAKEN: Record<string, string> = { users_email_key: 'email', users_phone_key: 'phone' };

const STAFF_COLUMNS = `u.id, u.email, u.phone, u.status, ARRAY(
  SELECT r.role_code FROM user_roles r
   WHERE r.user_id = u.id AND r.revoked_at IS NULL) AS roles`;

const toStaff = (row: Record<string, unknown>): StaffMember => ({
  id: row['id'] as string,
  email: row['email'] as string | null,
  phone: row['phone'] as string | null,
  status: row['status'] as StaffMember['status'],
  roles: inRoleOrder(row['roles'] as string[]),
});

async function grant(
  tx: Transaction,
  userId: string,
  roles: readonly StaffRole[],
  by: string | null,
) {
  await tx.query(
    `INSERT INTO user_roles (user_id, role_code, granted_by)
     SELECT $1, unnest($2::text[]), $3`,
    [userId, roles, by],
  );
}

/** Ids and role names only: events are kept and copied to the queue. */
function announce(
  tx: Transaction,
  change: { userId: string; changedBy: string | null; before: StaffRole[]; after: StaffRole[] },
) {
  return publishEvent(
    tx,
    createEnvelope({
      id: randomUUID(),
      type: 'role.changed',
      occurredAt: new Date().toISOString(),
      payload: { ...change },
    }),
  );
}

export class PgStaffStore implements StaffStore {
  constructor(private readonly pool: Pool) {}

  async list({ pageSize, offset }: PageParams) {
    const staffOnly = 'FROM users u WHERE u.account_type = ANY($1::text[])';
    const [page, count] = await Promise.all([
      this.pool.query(
        `SELECT ${STAFF_COLUMNS} ${staffOnly} ORDER BY u.created_at, u.id LIMIT $2 OFFSET $3`,
        [STAFF_ROLES, pageSize, offset],
      ),
      this.pool.query(`SELECT count(*)::int AS total ${staffOnly}`, [STAFF_ROLES]),
    ]);
    return { staff: page.rows.map(toStaff), total: count.rows[0]!['total'] as number };
  }

  async create(staff: NewStaff, tx?: Transaction): Promise<StaffMember> {
    try {
      return await (tx
        ? this.insert(staff, tx)
        : inTransaction(this.pool, (own) => this.insert(staff, own)));
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      const field = code === UNIQUE_VIOLATION ? TAKEN[constraint ?? ''] : undefined;
      if (!field) throw error;
      throw new DomainError('CONFLICT', `An account with this ${field} already exists`, {
        fields: { [field]: 'is already registered' },
      });
    }
  }

  private async insert(staff: NewStaff, tx: Transaction): Promise<StaffMember> {
    const roles = inRoleOrder(staff.roles);
    const { rows } = await tx.query(
      `INSERT INTO users (account_type, email, phone, password_hash)
       VALUES ($1, $2, $3, $4) RETURNING id, email, phone, status`,
      [roles[0], staff.email, staff.phone, staff.passwordHash],
    );
    const created = toStaff({ ...rows[0]!, roles });
    await grant(tx, created.id, roles, staff.invitedBy);
    await announce(tx, {
      userId: created.id,
      changedBy: staff.invitedBy,
      before: [],
      after: roles,
    });
    return created;
  }

  setRoles(
    userId: string,
    roles: readonly StaffRole[],
    changedBy: string,
  ): Promise<StaffMember | undefined> {
    return inTransaction(this.pool, async (tx) => {
      // Locked, so that two changes of one person happen one after the other.
      const { rows: locked } = await tx.query(
        `SELECT id FROM users WHERE id = $1 AND account_type = ANY($2::text[])
            FOR NO KEY UPDATE`,
        [userId, STAFF_ROLES],
      );
      if (!locked[0]) return undefined;
      // Read after the lock, so that it includes what was saved while waiting.
      const { rows } = await tx.query(`SELECT ${STAFF_COLUMNS} FROM users u WHERE u.id = $1`, [
        userId,
      ]);
      const member = toStaff(rows[0]!);
      const before = member.roles;
      const after = inRoleOrder(roles);
      const removed = before.filter((role) => !after.includes(role));
      const added = after.filter((role) => !before.includes(role));
      if (!removed.length && !added.length) return member;

      await tx.query(
        `UPDATE user_roles SET revoked_at = now(), revoked_by = $3
          WHERE user_id = $1 AND role_code = ANY($2::text[]) AND revoked_at IS NULL`,
        [userId, removed, changedBy],
      );
      await grant(tx, userId, added, changedBy);
      await announce(tx, { userId, changedBy, before, after });
      return { ...member, roles: after };
    });
  }
}

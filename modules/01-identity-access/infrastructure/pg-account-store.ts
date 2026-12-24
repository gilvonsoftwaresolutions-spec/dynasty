import { randomUUID } from 'node:crypto';
import { createEnvelope, DomainError } from '@dm/contracts';
import { inTransaction, publishEvent, type Transaction } from '@dm/platform';
import type {
  Account,
  AccountStore,
  Identifier,
  LoginAttempt,
  NewAccount,
  StoredAccount,
} from '../application/accounts.js';

type Pool = Parameters<typeof inTransaction>[0];

const UNIQUE_VIOLATION = '23505';
const TAKEN: Record<string, string> = { users_email_key: 'email', users_phone_key: 'phone' };

function conflictFrom(error: unknown): unknown {
  const { code, constraint } = error as { code?: string; constraint?: string };
  const field = code === UNIQUE_VIOLATION ? TAKEN[constraint ?? ''] : undefined;
  if (!field) return error;
  return new DomainError('CONFLICT', `An account with this ${field} already exists`, {
    fields: { [field]: 'is already registered' },
  });
}

const toAccount = (row: Record<string, unknown>): Account => ({
  id: row['id'] as string,
  accountType: row['account_type'] as Account['accountType'],
  email: row['email'] as string | null,
  phone: row['phone'] as string | null,
});

export class PgAccountStore implements AccountStore {
  constructor(private readonly pool: Pool) {}

  async create(account: NewAccount, tx?: Transaction): Promise<Account> {
    try {
      return await (tx
        ? this.insert(account, tx)
        : inTransaction(this.pool, (own) => this.insert(account, own)));
    } catch (error) {
      // The database decides, so two requests at the same moment cannot both succeed.
      throw conflictFrom(error);
    }
  }

  private async insert(account: NewAccount, tx: Transaction): Promise<Account> {
    const { rows } = await tx.query(
      `INSERT INTO users (account_type, email, phone, password_hash)
       VALUES ($1, $2, $3, $4) RETURNING id, account_type, email, phone`,
      [account.accountType, account.email, account.phone, account.passwordHash],
    );
    const created = toAccount(rows[0]!);
    await publishEvent(
      tx,
      createEnvelope({
        id: randomUUID(),
        type: 'user.registered',
        occurredAt: new Date().toISOString(),
        // No email or phone: events are kept and copied to the queue.
        payload: { userId: created.id, accountType: created.accountType },
      }),
    );
    return created;
  }

  async find(identifier: Identifier): Promise<StoredAccount | undefined> {
    const [column, value] =
      'email' in identifier ? ['email', identifier.email] : ['phone', identifier.phone];
    const { rows } = await this.pool.query(
      `SELECT id, account_type, email, phone, password_hash, status FROM users
       WHERE ${column} = $1`,
      [value],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      ...toAccount(row),
      passwordHash: row['password_hash'] as string,
      status: row['status'] as StoredAccount['status'],
    };
  }

  async recordLogin({ userId, outcome, ipAddress, userAgent }: LoginAttempt): Promise<void> {
    await this.pool.query(
      `INSERT INTO login_events (user_id, outcome, ip_address, user_agent)
       VALUES ($1, $2, $3, $4)`,
      [userId, outcome, ipAddress, userAgent],
    );
  }
}

// Module 22 (task 220): PostgreSQL connections and transactions.
import { Logger } from '@nestjs/common';
import pg from 'pg';

export interface SqlExecutor {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

/** A connection inside BEGIN ... COMMIT. Only `inTransaction` creates one. */
export interface Transaction extends SqlExecutor {
  readonly inTransaction: true;
}

export function createPool(connectionString: string, options?: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool({ connectionString, ...options });
  // Without a listener, a dropped idle connection would stop the whole process.
  pool.on('error', (error) => new Logger('Database').error(`Connection lost (${error.name})`));
  return pool;
}

/** Runs `work` in one transaction: everything is saved, or nothing is. */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const tx: Transaction = {
      inTransaction: true,
      query: (text, values) => client.query(text, values),
    };
    const result = await work(tx);
    // PostgreSQL answers ROLLBACK here if an earlier statement failed and the error was swallowed.
    const end = await client.query('COMMIT');
    if (end.command !== 'COMMIT') throw new Error('The transaction was rolled back');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => (broken = true));
    throw error;
  } finally {
    client.release(broken);
  }
}

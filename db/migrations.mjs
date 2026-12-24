// Migration tooling (task 218, Module 22). The rules are in docs/database.md.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const UP = /^(\d{4})_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/;
const LOCK = 727274;
/** A change that cannot get its table lock gives up, so that it does not stall the application. */
const LOCK_TIMEOUT = '10s';

/** A mistake in the files, the request or the database that the person can put right. */
export class MigrationError extends Error {}

/** Removes comments, quoted text and function bodies, leaving the statements themselves. */
const bareSql = (sql) =>
  sql.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\1/g,
    ' ',
  );

const TRANSACTION = /(?:^|;)\s*(?:begin|commit|rollback|abort|end|start\s+transaction)\b/i;
const CONCURRENTLY = /\bconcurrently\b/i;

/** Reads `NNNN_name.sql` and `NNNN_name.down.sql` pairs, and reports every broken file rule. */
export function readMigrations(folder) {
  const files = readdirSync(folder)
    .filter((name) => name !== '.gitkeep')
    .sort();
  const read = (name) => readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n');
  const problems = [];
  const migrations = [];
  const versions = new Set();

  for (const name of files) {
    if (name.endsWith('.down.sql')) {
      if (!files.includes(name.replace(/\.down\.sql$/, '.sql'))) {
        problems.push(`${name}: there is no migration that it undoes`);
      }
      continue;
    }
    const version = UP.exec(name)?.[1];
    if (!version || version === '0000') {
      problems.push(`${name}: name it NNNN_lower_case_words.sql, starting from 0001`);
      continue;
    }
    if (versions.has(version)) problems.push(`${name}: the number ${version} is used twice`);
    versions.add(version);

    const downName = name.replace(/\.sql$/, '.down.sql');
    const up = read(name);
    const down = files.includes(downName) ? read(downName) : undefined;
    if (down === undefined) problems.push(`${name}: ${downName} is missing`);
    for (const [file, sql] of [
      [name, up],
      [downName, down],
    ]) {
      if (sql === undefined) continue;
      const bare = bareSql(sql);
      if (!bare.replace(/[;\s]/g, '')) problems.push(`${file}: has no SQL statement`);
      if (TRANSACTION.test(bare)) {
        problems.push(`${file}: remove BEGIN/COMMIT/ROLLBACK, the tool makes the transaction`);
      }
      if (CONCURRENTLY.test(bare)) {
        problems.push(`${file}: CONCURRENTLY cannot run inside a transaction`);
      }
    }
    const checksum = createHash('sha256').update(up).digest('hex');
    migrations.push({ version, name, up, down, checksum });
  }
  if (problems.length) throw new MigrationError(`Broken migration files:\n${problems.join('\n')}`);
  return migrations;
}

async function inTransaction(client, work) {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** Only one run at a time; a second one waits and then finds the work already done. */
async function locked(client, work) {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK]);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now())`);
    return await work();
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK]);
  }
}

/**
 * Compares the files with what the database has applied. `newer` are migrations applied by a later
 * release than this code: normal after going back to an older version.
 */
async function compare(client, migrations) {
  const { rows } = await client.query('SELECT name, checksum FROM schema_migrations');
  const applied = new Map(rows.map((row) => [row.name, row.checksum]));
  for (const { name, checksum } of migrations) {
    if (applied.has(name) && applied.get(name) !== checksum) {
      throw new MigrationError(`Applied migration changed: ${name}`);
    }
  }
  const known = new Set(migrations.map((m) => m.name));
  const newest = migrations.at(-1)?.version ?? '0000';
  const unknown = rows.map((row) => row.name).filter((name) => !known.has(name));
  const lost = unknown.filter((name) => name.slice(0, 4) <= newest);
  if (lost.length) {
    throw new MigrationError(`Applied migration missing or renamed: ${lost.sort().join(', ')}`);
  }
  return { applied, newer: unknown.sort() };
}

async function applyUp(client, { name, up, checksum }) {
  await inTransaction(client, async () => {
    await client.query(up);
    await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
      name,
      checksum,
    ]);
  });
}

async function applyDown(client, { name, down }) {
  await inTransaction(client, async () => {
    await client.query(down);
    await client.query('DELETE FROM schema_migrations WHERE name = $1', [name]);
  });
}

/** Applies every pending migration. Running it again changes nothing. */
export function migrateUp(client, migrations, log = () => {}) {
  return locked(client, async () => {
    const { applied, newer } = await compare(client, migrations);
    const pending = migrations.filter((m) => !applied.has(m.name));
    const highest = [...applied.keys()].sort().at(-1)?.slice(0, 4) ?? '0000';
    const late = pending.filter((m) => m.version < highest);
    if (late.length) {
      throw new MigrationError(
        `Numbered before a migration that is already applied: ${late.map((m) => m.name).join(', ')}. Give it the next free number.`,
      );
    }
    if (newer.length) log(`Note: applied by a newer release: ${newer.join(', ')}`);
    for (const migration of pending) {
      await applyUp(client, migration);
      log(`Applied ${migration.name}`);
    }
  });
}

/**
 * Undoes every applied migration numbered above `target`, newest first. `0000` undoes all.
 * Asking for the same target again changes nothing.
 */
export function rollbackTo(client, migrations, target, log = () => {}) {
  if (target !== '0000' && !migrations.some((m) => m.version === target)) {
    throw new MigrationError('Give the number of a migration to go back to, or 0000 for none');
  }
  return locked(client, async () => {
    const { applied, newer } = await compare(client, migrations);
    if (newer.length) {
      throw new MigrationError(`Use the newer code to undo: ${newer.join(', ')}`);
    }
    const undo = migrations.filter((m) => m.version > target && applied.has(m.name)).reverse();
    for (const migration of undo) {
      await applyDown(client, migration);
      log(`Undid ${migration.name}`);
    }
  });
}

/** Every migration and whether it is applied. */
export function status(client, migrations) {
  return locked(client, async () => {
    const { applied, newer } = await compare(client, migrations);
    return [
      ...migrations.map(({ name }) => ({ name, state: applied.has(name) ? 'applied' : 'pending' })),
      ...newer.map((name) => ({ name, state: 'applied by a newer release' })),
    ];
  });
}

export { applyDown, applyUp, locked };

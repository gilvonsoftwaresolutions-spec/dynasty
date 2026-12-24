// Usage: node db/cli.mjs create | migrate | status | rollback <number> | check | manifest | seed | reset
// The rules are in docs/database.md.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkMigrations, compareManifest } from './check.mjs';
import { MigrationError, migrateUp, readMigrations, rollbackTo, status } from './migrations.mjs';

/** Refusals: shown as one plain message, without a stack trace. */
class Refused extends Error {}

const url = process.env.DATABASE_URL;
let database;

function readDatabaseName() {
  if (!url) throw new Refused('DATABASE_URL is not set. Copy .env.example to .env.');
  if (!URL.canParse(url)) throw new Refused('DATABASE_URL is not a database address');
  database = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/^[a-z_][a-z0-9_]*$/.test(database)) throw new Refused('Unexpected database name');
}

async function connect(connectionString, work) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

function onServer(work) {
  const maintenanceUrl = new URL(url);
  maintenanceUrl.pathname = '/postgres';
  return connect(maintenanceUrl.href, work);
}

const MANIFEST = new URL('schema-manifest.txt', import.meta.url);
const migrationFiles = () => readMigrations(fileURLToPath(new URL('migrations', import.meta.url)));

async function create() {
  await onServer(async (client) => {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    if (!found.rowCount) await client.query(`CREATE DATABASE "${database}"`);
  });
}

async function migrate() {
  const migrations = migrationFiles();
  await connect(url, (client) => migrateUp(client, migrations, console.log));
}

async function showStatus() {
  const migrations = migrationFiles();
  const rows = await connect(url, (client) => status(client, migrations));
  for (const { name, state } of rows) console.log(`${name}  ${state}`);
}

/** For commands that destroy data. */
function assertDisposable() {
  const { hostname, searchParams } = new URL(url);
  // `?host=` would connect somewhere other than the address shows.
  const local = ['localhost', '127.0.0.1'].includes(hostname) && !searchParams.has('host');
  if (!local || !['development', 'test'].includes(process.env.APP_ENV)) {
    throw new Refused('Refused: only allowed on a local development or test database.');
  }
}

async function rollback(target) {
  assertDisposable();
  const migrations = migrationFiles();
  await connect(url, (client) => rollbackTo(client, migrations, target, console.log));
}

async function check() {
  assertDisposable();
  const built = await checkMigrations(url, migrationFiles(), console.log);
  compareManifest(readFileSync(MANIFEST, 'utf8'), built);
  console.log('Schema manifest matches');
}

/** Rewrites the manifest from the migrations, on a new, empty database. */
async function manifest() {
  assertDisposable();
  writeFileSync(MANIFEST, await checkMigrations(url, migrationFiles()));
}

async function seed() {
  assertDisposable();
  const folder = new URL('seeds/', import.meta.url);
  await connect(url, async (client) => {
    for (const name of readdirSync(folder)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await client.query('BEGIN');
      try {
        await client.query(readFileSync(new URL(name, folder), 'utf8'));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      console.log(`Seeded ${name}`);
    }
  });
}

async function reset() {
  assertDisposable();
  await onServer((client) => client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`));
  await create();
  await migrate();
  await seed();
}

const COMMANDS = { create, migrate, status: showStatus, rollback, check, manifest, seed, reset };

try {
  const [name, ...args] = process.argv.slice(2);
  const wanted = name === 'rollback' ? 1 : 0;
  if (!Object.hasOwn(COMMANDS, name ?? '') || args.length !== wanted) {
    throw new Refused(
      'Use one of: create, migrate, status, rollback <number>, check, manifest, seed, reset',
    );
  }
  readDatabaseName();
  await COMMANDS[name](...args);
  console.log('Done');
} catch (error) {
  const expected = error instanceof Refused || error instanceof MigrationError;
  console.error(expected ? error.message : error);
  process.exitCode = 1;
}

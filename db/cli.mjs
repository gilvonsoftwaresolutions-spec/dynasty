// Usage: node db/cli.mjs create | migrate | seed | reset
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');
const database = decodeURIComponent(new URL(url).pathname.slice(1));
if (!/^[a-z_][a-z0-9_]*$/.test(database)) throw new Error('Unexpected database name');

async function connect(connectionString, work) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

const maintenanceUrl = new URL(url);
maintenanceUrl.pathname = '/postgres';
const onServer = (work) => connect(maintenanceUrl.href, work);

const sqlFiles = (folder) =>
  readdirSync(new URL(folder, import.meta.url))
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({
      name,
      sql: readFileSync(new URL(folder + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n'),
    }));

async function inTransaction(client, work) {
  await client.query('BEGIN');
  try {
    await work();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function create() {
  await onServer(async (client) => {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    if (!found.rowCount) await client.query(`CREATE DATABASE "${database}"`);
  });
}

async function migrate() {
  await connect(url, async (client) => {
    // Stops two migration runs from working at the same time.
    await client.query('SELECT pg_advisory_lock(727274)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map(
      (await client.query('SELECT name, checksum FROM schema_migrations')).rows.map((r) => [
        r.name,
        r.checksum,
      ]),
    );
    for (const { name, sql } of sqlFiles('./migrations/')) {
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`Applied migration changed: ${name}`);
        continue;
      }
      await inTransaction(client, async () => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          name,
          checksum,
        ]);
      });
      console.log(`Applied ${name}`);
    }
  });
}

function assertDisposable() {
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  if (!local || !['development', 'test'].includes(process.env.APP_ENV)) {
    throw new Error('Refused: only allowed on a local development or test database.');
  }
}

async function seed() {
  assertDisposable();
  await connect(url, async (client) => {
    for (const { name, sql } of sqlFiles('./seeds/')) {
      await inTransaction(client, () => client.query(sql));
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

const command = { create, migrate, seed, reset }[process.argv[2]];
if (!command) throw new Error('Use one of: create, migrate, seed, reset');
await command();
console.log('Done');

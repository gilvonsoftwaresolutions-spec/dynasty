// Needs PostgreSQL with PostGIS (DATABASE_URL). Uses its own throwaway databases only.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkMigrations } from '../check.mjs';
import { MigrationError, migrateUp, readMigrations, rollbackTo, status } from '../migrations.mjs';
import { standardsProblems } from '../standards.mjs';

const base = new URL(process.env.DATABASE_URL);
const at = (database) => Object.assign(new URL(base), { pathname: `/${database}` }).href;
const name = `dm_migration_test_${process.pid}`;
const folders = [];
let admin;
let client;

function migrationsOf(files) {
  const folder = mkdtempSync(join(tmpdir(), 'dm-db-'));
  folders.push(folder);
  for (const [file, sql] of Object.entries(files)) writeFileSync(join(folder, file), sql);
  return readMigrations(folder);
}
const step = (file, up, down) => ({ [`${file}.sql`]: up, [`${file}.down.sql`]: down });
const table = (file, t) =>
  step(file, `CREATE TABLE ${t} (id int PRIMARY KEY);`, `DROP TABLE ${t};`);
const one = table('0001_a', 'a');
const two = { ...one, ...table('0002_b', 'b') };

const tables = async () =>
  (
    await client.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    )
  ).rows
    .map((row) => row.tablename)
    .filter((t) => t !== 'schema_migrations');
const refused = (expected) => (error) =>
  error instanceof MigrationError && expected.test(error.message);

before(async () => {
  admin = new pg.Client({ connectionString: at('postgres') });
  await admin.connect();
});
beforeEach(async () => {
  await client?.end();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  client = new pg.Client({ connectionString: at(name) });
  await client.connect();
});
after(async () => {
  await client?.end();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
  folders.forEach((folder) => rmSync(folder, { recursive: true, force: true }));
});

describe('migrating and going back', () => {
  it('applies once, however often it is asked', async () => {
    const log = [];
    await migrateUp(client, migrationsOf(two), (line) => log.push(line));
    await migrateUp(client, migrationsOf(two), (line) => log.push(line));
    assert.deepEqual(log, ['Applied 0001_a.sql', 'Applied 0002_b.sql']);
    assert.deepEqual(await tables(), ['a', 'b']);
  });

  it('two runs at the same time apply each migration once', async () => {
    const other = new pg.Client({ connectionString: at(name) });
    await other.connect();
    try {
      await Promise.all([client, other].map((c) => migrateUp(c, migrationsOf(two))));
    } finally {
      await other.end();
    }
    assert.deepEqual(await tables(), ['a', 'b']);
  });

  it('goes back to a number, and asking again changes nothing', async () => {
    const migrations = migrationsOf(two);
    await migrateUp(client, migrations);
    await rollbackTo(client, migrations, '0001');
    await rollbackTo(client, migrations, '0001');
    assert.deepEqual(await tables(), ['a']);
    assert.deepEqual(
      (await status(client, migrations)).map((row) => row.state),
      ['applied', 'pending'],
    );
    await rollbackTo(client, migrations, '0000');
    assert.deepEqual(await tables(), []);
  });

  it('refuses a number that does not exist', async () => {
    const migrations = migrationsOf(one);
    for (const target of ['9999', '1', '', undefined, '0001; DROP TABLE a']) {
      assert.throws(() => rollbackTo(client, migrations, target), refused(/Give the number/));
    }
  });

  it('a failing migration leaves nothing behind', async () => {
    const broken = step('0002_b', 'CREATE TABLE b (id int PRIMARY KEY); SELECT 1/0;', 'SELECT 1;');
    await assert.rejects(
      migrateUp(client, migrationsOf({ ...one, ...broken })),
      /division by zero/,
    );
    assert.deepEqual(await tables(), ['a']);
    // The lock was given back, so a corrected file can run.
    await migrateUp(client, migrationsOf(two));
    assert.deepEqual(await tables(), ['a', 'b']);
  });

  it('refuses an applied file that was edited or removed, or one numbered too low', async () => {
    await migrateUp(client, migrationsOf({ ...one, ...table('0003_c', 'c') }));
    const edited = { ...table('0001_a', 'changed'), ...table('0003_c', 'c') };
    await assert.rejects(migrateUp(client, migrationsOf(edited)), refused(/changed: 0001_a/));
    await assert.rejects(
      migrateUp(client, migrationsOf(table('0003_c', 'c'))),
      refused(/missing or renamed: 0001_a/),
    );
    await assert.rejects(
      migrateUp(client, migrationsOf({ ...two, ...table('0003_c', 'c') })),
      refused(/already applied: 0002_b/),
    );
  });

  it('lets an older release start, but not undo what it does not know', async () => {
    await migrateUp(client, migrationsOf(two));
    const log = [];
    await migrateUp(client, migrationsOf(one), (line) => log.push(line));
    assert.match(log.join(), /newer release: 0002_b/);
    await assert.rejects(rollbackTo(client, migrationsOf(one), '0000'), refused(/newer code/));
    assert.deepEqual(await tables(), ['a', 'b']);
  });
});

describe('constraint and index standards', () => {
  const problems = async (sql) => {
    await client.query(sql);
    return standardsProblems(client);
  };
  const parent = 'CREATE TABLE p (id int PRIMARY KEY);';

  it('accepts a table that follows them', async () => {
    const sql = `${parent} CREATE TABLE c (id int PRIMARY KEY,
      p_id int NOT NULL REFERENCES p, code text UNIQUE CHECK (code <> ''));
      CREATE INDEX c_p_id ON c (p_id);`;
    assert.deepEqual(await problems(sql), []);
  });

  for (const [what, sql, expected] of [
    ['a missing primary key', 'CREATE TABLE c (id int);', /^c has no primary key/],
    [
      'a foreign key without an index',
      `${parent} CREATE TABLE c (id int PRIMARY KEY, p_id int REFERENCES p);`,
      /^c_p_id_fkey is a foreign key with no index/,
    ],
    [
      'an index that does not start with the foreign key',
      `${parent} CREATE TABLE c (id int PRIMARY KEY, p_id int REFERENCES p);
       CREATE INDEX c_both ON c (id, p_id);`,
      /c_p_id_fkey is a foreign key/,
    ],
    [
      'an index not named after its table',
      'CREATE TABLE c (id int PRIMARY KEY, x int); CREATE INDEX idx_x ON c (x);',
      /^idx_x must be named after its table/,
    ],
    [
      'a constraint not named after its table',
      'CREATE TABLE c (id int PRIMARY KEY, x int CONSTRAINT positive CHECK (x > 0));',
      /^positive must be named/,
    ],
    [
      'the same index twice',
      `CREATE TABLE c (id int PRIMARY KEY, x int);
       CREATE INDEX c_one ON c (x); CREATE INDEX c_two ON c (x);`,
      /^c_one and c_two are indexes on the same thing/,
    ],
    [
      'an unvalidated constraint',
      `CREATE TABLE c (id int PRIMARY KEY);
       ALTER TABLE c ADD CONSTRAINT c_positive CHECK (id > 0) NOT VALID;`,
      /^c_positive is left unvalidated/,
    ],
  ]) {
    it(`reports ${what}`, async () => {
      const found = await problems(sql);
      assert.ok(
        found.some((line) => expected.test(line)),
        found.join('\n'),
      );
    });
  }
});

describe('the empty database check', () => {
  const leftovers = async () =>
    (await admin.query(`SELECT 1 FROM pg_database WHERE datname LIKE '%\\_check\\_%'`)).rowCount;
  const check = (files) => checkMigrations(at(name), migrationsOf(files));

  it('passes for good migrations and removes its database', async () => {
    await check(two);
    assert.equal(await leftovers(), 0);
  });

  for (const [what, extra, expected] of [
    [
      'leaves a table behind',
      step('0002_b', 'CREATE TABLE b (id int PRIMARY KEY);', 'SELECT 1;'),
      /Undoing 0002_b\.sql leaves a difference/,
    ],
    [
      'leaves a column behind',
      step('0002_b', 'ALTER TABLE a ADD COLUMN x int;', 'SELECT 1;'),
      /column a\.x/,
    ],
    [
      'leaves rows behind',
      step('0002_b', 'INSERT INTO a VALUES (1);', 'SELECT 1;'),
      /rows public\.a 1/,
    ],
    [
      'breaks a standard',
      step('0002_b', 'CREATE TABLE b (id int);', 'DROP TABLE b;'),
      /b has no primary key/,
    ],
  ]) {
    it(`fails when a migration ${what}`, async () => {
      await assert.rejects(check({ ...one, ...extra }), refused(expected));
      assert.equal(await leftovers(), 0);
    });
  }
});

describe('the command line', () => {
  const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      env: { ...process.env, APP_ENV: 'test', DATABASE_URL: at(name), ...env },
    });
  const local = () => ['localhost', '127.0.0.1'].includes(base.hostname);

  it('migrates, shows the state and goes back', { skip: !local() }, async () => {
    assert.equal(run(['migrate']).status, 0);
    assert.match(run(['status']).stdout, /0003_notification_templates\.sql {2}applied/);
    assert.equal(run(['rollback', '0000']).status, 0);
    assert.deepEqual(await tables(), []);
    const files = readdirSync(new URL('../migrations', import.meta.url));
    assert.equal((run(['status']).stdout.match(/pending/g) ?? []).length, files.length / 2);
  });

  it('refuses to destroy anything on a server, and changes nothing', async () => {
    assert.equal(run(['migrate']).status, 0);
    const before = await tables();
    const remote = 'postgres://app:made-up@db.example.invalid:5432/dynasty_metro'; // secret-scan: allow
    for (const env of [
      { APP_ENV: 'production' },
      { APP_ENV: 'staging' },
      { DATABASE_URL: remote },
      { DATABASE_URL: `${at(name)}?host=db.example.invalid` },
    ]) {
      for (const args of [['rollback', '0000'], ['reset'], ['check'], ['seed']]) {
        const result = run(args, env);
        assert.equal(result.status, 1, args[0]);
        assert.match(result.stderr, /only allowed on a local/);
      }
    }
    assert.deepEqual(await tables(), before);
  });

  it('refuses bad input with a plain message', () => {
    for (const args of [[], ['drop'], ['rollback'], ['rollback', '1', '2'], ['migrate', 'x']]) {
      const result = run(args);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, /^Use one of/);
    }
    assert.match(run(['rollback', 'last']).stderr, /^Give the number/);
  });
});

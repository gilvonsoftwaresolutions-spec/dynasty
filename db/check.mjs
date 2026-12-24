// Proves on a new, empty database that every migration can be applied and undone (task 218).
import pg from 'pg';
import {
  applyDown,
  applyUp,
  locked,
  MigrationError,
  migrateUp,
  rollbackTo,
} from './migrations.mjs';
import { snapshot, standardsProblems } from './standards.mjs';

function same(before, after, what) {
  const added = after.filter((line) => !before.includes(line));
  const removed = before.filter((line) => !after.includes(line));
  if (added.length || removed.length) {
    const show = [...removed.map((l) => `- ${l}`), ...added.map((l) => `+ ${l}`)].join('\n');
    throw new MigrationError(`${what}:\n${show}`);
  }
}

async function onDatabase(url, work) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** The schema as manifest text. Row counts are data, so they are left out. */
const manifestText = (lines) => `${lines.filter((l) => !l.startsWith('rows ')).join('\n')}\n`;

/**
 * Returns the manifest of the schema that the migrations build.
 * The caller must already have made sure that this server may create and drop databases.
 */
export async function checkMigrations(url, migrations, log = () => {}) {
  const scratch = new URL(url);
  const name = `${decodeURIComponent(scratch.pathname.slice(1)).slice(0, 30)}_check_${process.pid}`;
  scratch.pathname = `/${name}`;
  const server = new URL(url);
  server.pathname = '/postgres';
  const drop = `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`;

  let manifest;

  await onDatabase(server.href, async (admin) => {
    await admin.query(drop);
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    try {
      await onDatabase(scratch.href, async (client) => {
        const empty = await snapshot(client);

        // One at a time: each undo must give back exactly what was there before.
        await locked(client, async () => {
          for (const migration of migrations) {
            const before = await snapshot(client);
            await applyUp(client, migration);
            await applyDown(client, migration);
            same(before, await snapshot(client), `Undoing ${migration.name} leaves a difference`);
            await applyUp(client, migration);
            log(`Up and down: ${migration.name}`);
          }
        });

        const problems = await standardsProblems(client);
        if (problems.length) {
          throw new MigrationError(`Constraint and index standards:\n${problems.join('\n')}`);
        }

        // All together, as a real rollback does it, and then forward again.
        const full = await snapshot(client);
        manifest = manifestText(full);
        await rollbackTo(client, migrations, '0000');
        same(empty, await snapshot(client), 'Undoing everything does not leave an empty database');
        await migrateUp(client, migrations);
        same(full, await snapshot(client), 'Migrating again gives a different schema');
      });
    } finally {
      await admin.query(drop);
    }
  });
  return manifest;
}

/** Fails, naming the differences, when the committed manifest is not what the migrations build. */
export function compareManifest(committed, built) {
  const lines = (text) => text.replaceAll('\r\n', '\n').split('\n');
  same(lines(committed), lines(built), 'Schema manifest is out of date. Run pnpm db:manifest');
}

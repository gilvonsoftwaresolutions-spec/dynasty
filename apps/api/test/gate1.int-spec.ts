// Gate 1 (task 438): do the parts of Phase 1 agree with each other?
// Needs PostgreSQL and Redis running, and a migrated database.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { REQUEST_STATUSES, ROLES, SERVICE_TYPES, STAFF_ROLES } from '@dm/contracts';
import { loadConfig } from '@dm/platform';
import pg from 'pg';
import { createApp } from '../src/create-app.js';

const config = loadConfig();
const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** Each table's owner, from the "Task N, Module NN" comment above it in its migration. */
function declaredOwners(): Map<string, Set<string>> {
  const owners = new Map<string, Set<string>>();
  for (const file of readdirSync(join(root, 'db/migrations')).sort()) {
    if (file.endsWith('.down.sql')) continue;
    let module: string | undefined;
    for (const line of read(`db/migrations/${file}`).split('\n')) {
      module = /^-- Task \d+, Module (\d\d)/.exec(line)?.[1] ?? module;
      const table = /^CREATE TABLE (\w+)/.exec(line)?.[1];
      if (table) owners.set(table, (owners.get(table) ?? new Set()).add(module ?? 'none'));
    }
  }
  return owners;
}

/** Product source files (no tests, no build output). */
function sources(dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (['node_modules', 'dist', 'tests', 'test'].includes(entry.name)) return [];
    if (entry.isDirectory()) return sources(path);
    return /\.ts$/.test(entry.name) && !/\.(int-)?spec\.ts$/.test(entry.name) ? [path] : [];
  });
}

const moduleOf = (path: string) =>
  /^modules\/(\d\d)-/.exec(path)?.[1] ?? (path.startsWith('platform/') ? '22' : 'app');

describe('Gate 1: foundation', () => {
  let db: pg.Client;
  let app: INestApplication;
  const rows = async (sql: string) => (await db.query(sql)).rows;

  beforeAll(async () => {
    db = new pg.Client({ connectionString: config.DATABASE_URL });
    await db.connect();
    app = await createApp(config);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db?.end();
  });

  it('gives every delivered table exactly one owning module', async () => {
    const tables = await rows(
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'
       AND tablename NOT IN ('spatial_ref_sys', 'schema_migrations') ORDER BY 1`,
    );
    const owners = declaredOwners();
    const wrong = tables.filter(({ name }) => {
      const found = owners.get(name);
      return found?.size !== 1 || found.has('none');
    });
    expect(tables.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('defines each foreign key once', async () => {
    const twice = await rows(
      `SELECT conrelid::regclass::text AS "table", conkey FROM pg_constraint
       WHERE contype = 'f' GROUP BY conrelid, conkey HAVING count(*) > 1`,
    );
    expect(twice).toEqual([]);
  });

  it('lets only the owning module write a table', () => {
    const owners = declaredOwners();
    const wrong: string[] = [];
    let writes = 0;
    for (const path of ['modules', 'platform', 'apps/api/src', 'apps/worker/src'].flatMap(
      sources,
    )) {
      const code = read(path);
      // Capital letters only: that is how every statement in this project is written.
      for (const [, table] of code.matchAll(
        /\b(?:INSERT INTO|DELETE FROM|TRUNCATE(?: TABLE)?|UPDATE(?! SKIP| OF))\s+([a-z_]+|\$\{)/g,
      )) {
        writes += 1;
        if (!owners.get(table!)?.has(moduleOf(path))) wrong.push(`${path} writes ${table}`);
      }
    }
    expect(writes).toBeGreaterThan(20);
    expect(wrong).toEqual([]);
  });

  it('allows in the database what the contracts allow', async () => {
    const allowed = async (table: string, constraint: string) => {
      const [row] = await rows(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conrelid = '${table}'::regclass AND conname = '${constraint}'`,
      );
      return [...String(row?.def).matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort();
    };
    expect(await allowed('service_requests', 'service_requests_status_check')).toEqual(
      [...REQUEST_STATUSES].sort(),
    );
    expect(await allowed('service_requests', 'service_requests_service_type_check')).toEqual(
      [...SERVICE_TYPES].sort(),
    );
    const roles = await rows('SELECT code, is_staff FROM roles');
    expect(roles.map((r) => r.code).sort()).toEqual([...ROLES].sort());
    expect(
      roles
        .filter((r) => r.is_staff)
        .map((r) => r.code)
        .sort(),
    ).toEqual([...STAFF_ROLES].sort());
    const services = await rows('SELECT code FROM service_types');
    expect(services.map((r) => r.code).sort()).toEqual([...SERVICE_TYPES].sort());
  });

  /** "METHOD /path/{id}" for every route the running application has. */
  function routes(): string[] {
    type Layer = { route?: { path: string; methods: Record<string, boolean> } };
    const express = app.getHttpAdapter().getInstance() as { router: { stack: Layer[] } };
    return express.router.stack.flatMap(({ route }) =>
      route
        ? Object.keys(route.methods).map(
            (method) => `${method.toUpperCase()} ${route.path.replace(/:(\w+)/g, '{$1}')}`,
          )
        : [],
    );
  }

  it('registers no HTTP route twice', () => {
    const all = routes().map((r) => r.replace(/\{\w+\}/g, '{}'));
    expect(all.length).toBeGreaterThan(20);
    expect(all.filter((r, i) => all.indexOf(r) !== i)).toEqual([]);
  });

  it('serves exactly the addresses the API contract marks as built', () => {
    type Paths = Record<string, Record<string, { 'x-implemented'?: boolean }>>;
    const { paths } = JSON.parse(read('packages/contracts/openapi.json')) as { paths: Paths };
    const shape = (r: string) => r.replace(/\{\w+\}/g, '{}');
    const built = Object.entries(paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, operation]) => operation['x-implemented'])
        .map(([method]) => shape(`${method.toUpperCase()} ${path}`)),
    );
    // The download behind a signed link is not a client operation, so it is not in the contract.
    const served = routes()
      .map(shape)
      .filter((r) => r !== 'GET /api/v1/files/{}/content');
    expect({
      marked_but_not_served: built.filter((r) => !served.includes(r)),
      served_but_not_marked: served.filter((r) => !built.includes(r)),
    }).toEqual({ marked_but_not_served: [], served_but_not_marked: [] });
  });

  // Each attempt runs in a transaction that is rolled back, so nothing is left behind.
  const ID = 'gen_random_uuid()';
  const samples: Record<string, string> = {
    audit_log: `INSERT INTO audit_log (occurred_at, action, entity_type, entity_id)
      VALUES (now(), 'gate.test', 'gate', '1')`,
    activity_log: `INSERT INTO activity_log (occurred_at, user_id, action, entity_type, entity_id)
      VALUES (now(), ${ID}, 'gate.test', 'gate', '1')`,
    service_request_status_history: `INSERT INTO service_requests
      (id, customer_id, service_type, quote_id, amount)
      VALUES (${ID}, ${ID}, 'parcel', ${ID}, 100)`,
  };

  describe.each([
    ['audit_log', 'action'],
    ['activity_log', 'action'],
    ['service_request_status_history', 'request_id'],
  ])('%s is append-only in the database', (table, column) => {
    it.each([
      ['UPDATE', `UPDATE ${table} SET ${column} = ${column}`],
      ['DELETE', `DELETE FROM ${table}`],
      ['TRUNCATE', `TRUNCATE ${table}`],
    ])('refuses %s', async (_verb, statement) => {
      await db.query('BEGIN');
      try {
        await db.query(samples[table]!);
        await expect(db.query(statement)).rejects.toThrow(/can only be added to|append/i);
      } finally {
        await db.query('ROLLBACK');
      }
    });
  });

  // Moved to Gate 2 (task 439): remove .skip there, after task 175 builds the ledger.
  it.skip('enforces ledger balance and append-only rules (task 175 tables)', async () => {
    const ledger = await rows(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE '%ledger%'`,
    );
    expect(ledger, 'no ledger table exists, so no ledger rule can be enforced').not.toEqual([]);
  });

  it('has the canonical schema manifest (task 452) and CI checks it', () => {
    const found = ['db', 'docs', 'packages/contracts', 'tools'].flatMap((dir) =>
      (readdirSync(join(root, dir), { recursive: true }) as string[])
        .filter((name) => /manifest/i.test(name) && !name.includes('node_modules'))
        .map((name) => `${dir}/${name}`),
    );
    expect(found, 'no schema manifest file in the project').not.toEqual([]);
    expect(read('.github/workflows/ci.yml')).toMatch(/manifest|schema.?diff/i);
  });

  it('has CI run the boundary, lint, migration and contract checks', () => {
    const ci = read('.github/workflows/ci.yml');
    const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    for (const step of ['pnpm lint', 'pnpm db:check', 'pnpm test:integration']) {
      expect(ci).toContain(`run: ${step}`);
    }
    expect(scripts.lint).toContain('pnpm boundaries');
    expect(scripts['test:integration']).toContain('@dm/api test:integration');
    expect(ci).toMatch(/all-checks:[\s\S]*needs: \[javascript,/);
  });
});

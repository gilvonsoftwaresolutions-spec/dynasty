// Gate 1 (task 438): the built API and worker running as real processes, with real PostgreSQL and
// Redis. Run `pnpm build` and `pnpm db:reset` first, then `pnpm test:gate1`. Local and CI only.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

const port = 4199;
const api = `http://127.0.0.1:${port}/api/v1`;
const files = mkdtempSync(join(tmpdir(), 'gate1-'));
const env = {
  ...process.env,
  API_PORT: String(port),
  CORS_ORIGINS: 'http://localhost:3000,http://localhost:3001',
  FILES_DIR: files,
  FILE_URL_SECRET: 'gate1-example-value-for-links-only-0000', // secret-scan: allow
};
const password = 'Gate-one-test-passphrase-1'; // secret-scan: allow
const db = new pg.Client({ connectionString: env.DATABASE_URL });
const running = [];
let rider;
let restaurant;
let adminKey;

async function call(path, { token, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
  const form = body instanceof FormData;
  const reply = await fetch(`${api}${path}`, {
    method,
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body && !form && { 'content-type': 'application/json' }),
      ...(method === 'POST' && { 'idempotency-key': randomUUID() }),
      ...headers,
    },
    body: body && !form ? JSON.stringify(body) : body,
  });
  const text = await reply.text();
  return { status: reply.status, body: text.startsWith('{') ? JSON.parse(text) : text };
}

function appCode(key) {
  const bits = [...key.replaceAll(' ', '').toUpperCase()]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const bytes = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', bytes).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

before(async () => {
  await db.connect();
  for (const main of ['apps/api/dist/main.js', 'apps/worker/dist/main.js']) {
    const child = spawn('node', [main], { env, stdio: ['ignore', 'ignore', 'inherit'] });
    running.push(child);
  }
  for (let i = 0; i < 100; i += 1) {
    if ((await fetch(`${api}/health`).catch(() => null))?.ok) return;
    await sleep(100);
  }
  throw new Error('The API did not start');
});

after(async () => {
  for (const child of running) child.kill('SIGTERM');
  await db.end();
  rmSync(files, { recursive: true, force: true });
});

test('an account for each app signs in through the API (local server, NOT staging)', async () => {
  for (const [i, accountType] of ['customer', 'rider', 'restaurant'].entries()) {
    const email = `gate1-${accountType}-${process.pid}@example.com`;
    const made = await call('/auth/register', {
      body: {
        accountType,
        email,
        phone: `07${String(process.pid).padStart(7, '0')}${i}`,
        password,
      },
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const session = await call('/auth/login', { body: { email, password } });
    assert.equal(session.status, 200);
    const me = await call('/me', { token: session.body.accessToken }); // secret-scan: allow (a variable name, not a value)
    assert.equal(me.status, 200);
    if (accountType === 'restaurant') restaurant = session.body;
    if (accountType === 'rider') rider = { ...session.body, id: session.body.user.id };
  }
  // The admin dashboard: the first admin, with the second factor.
  const email = 'gate1-admin@example.com';
  execFileSync('node', ['modules/01-identity-access/dist/presentation/first-admin.cli.js'], {
    env: { ...env, FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: password },
  });
  const login = await call('/auth/login', { body: { email, password } });
  assert.equal(login.status, 200, 'needs a database with no earlier admin: pnpm db:reset');
  const token = login.body.accessToken; // secret-scan: allow (a variable name, not a value)
  assert.equal((await call('/admin/audit', { token })).status, 403);
  const enrol = await call('/auth/mfa/enrol', { token, body: {} });
  assert.equal(enrol.status, 200);
  adminKey = enrol.body.secret;
  const code = appCode(adminKey);
  assert.equal((await call('/auth/mfa/verify', { token, body: { code } })).status, 200);
  assert.equal((await call('/admin/audit', { token })).status, 200);
});

test('queue and audit: an event goes API -> outbox -> Redis -> worker -> log', async () => {
  let count = 0;
  for (let i = 0; i < 150 && !count; i += 1) {
    const sql = 'SELECT count(*)::int AS n FROM activity_log WHERE user_id = $1';
    count = (await db.query(sql, [rider.id])).rows[0].n;
    if (!count) await sleep(100);
  }
  assert.ok(count > 0, 'the worker recorded nothing within 15 seconds');
});

test('files: upload, signed link, download the same bytes, refuse a changed link', async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
  const form = new FormData();
  form.set('file', new Blob([bytes], { type: 'image/png' }), 'id.png');
  const saved = await call('/files', { token: rider.accessToken, body: form }); // secret-scan: allow (a variable name, not a value)
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const link = await call(`/files/${saved.body.file.id}/url`, { token: rider.accessToken }); // secret-scan: allow (a variable name, not a value)
  assert.equal(link.status, 200);
  const url = new URL(link.body.url, api);
  const got = await fetch(url);
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), bytes);
  url.searchParams.set('signature', 'changed');
  assert.notEqual((await fetch(url)).status, 200);
});

test('both websites sign in with their own session code (local server, NOT staging)', async () => {
  // A code works only once, so wait for the next one.
  await sleep(30_000 - (Date.now() % 30_000) + 500);
  const run = (app, more) =>
    execFileSync('pnpm', ['--filter', app, 'exec', 'vitest', 'run', 'test/staging.smoke'], {
      env: { ...env, STAGING_API_URL: api, ...more },
      encoding: 'utf8',
    });
  const results = [
    run('admin_dashboard', {
      STAGING_WEB_ORIGIN: 'http://localhost:3001',
      STAGING_STAFF_EMAIL: 'gate1-admin@example.com',
      STAGING_STAFF_PASSWORD: password,
      STAGING_STAFF_TOTP_SECRET: adminKey,
    }),
    run('restaurant_portal', {
      STAGING_WEB_ORIGIN: 'http://localhost:3000',
      STAGING_ACCESS_TOKEN: restaurant.accessToken, // secret-scan: allow (a variable name, not a value)
      STAGING_REFRESH_TOKEN: restaurant.refreshToken, // secret-scan: allow (a variable name, not a value)
    }),
  ];
  for (const output of results) assert.match(output, /Tests .*3 passed/);
});

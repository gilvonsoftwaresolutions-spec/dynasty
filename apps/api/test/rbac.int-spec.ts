import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { InMemoryEmailSender, InMemorySmsSender, ROLES, type Role } from '@dm/contracts';
import {
  createFirstAdmin,
  PermissionGuard,
  PERMISSIONS,
  PgAccessStore,
  type PermissionCode,
} from '@dm/m01-identity-access';
import { applyApiConventions, createPool, loadConfig } from '@dm/platform';
import { Controller, Module, RequestMapping, RequestMethod } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { passSecondFactor } from './second-factor.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The application is built as in production: real tokens and the real permission check.
const config = loadConfig();
const schema = `test_rbac_${process.pid}`;
const password = 'correct horse';

const migration = (name: string) =>
  readFileSync(new URL(`../../../db/migrations/${name}.sql`, import.meta.url), 'utf8');

// The expected matrix comes from the contract, not from the code or the seed that are tested.
const STAFF: Role[] = ['admin', 'ops', 'finance', 'support'];
/** The words the guide uses that are not roles (docs/decisions/017-roles-and-permissions.md). */
const WORDS: Record<string, readonly Role[]> = {
  any: ROLES,
  staff: STAFF,
  provider: ['rider', 'driver'],
  owner: ['customer', 'rider', 'driver'],
};
const contract = JSON.parse(
  readFileSync(new URL('../../../packages/contracts/openapi.json', import.meta.url), 'utf8'),
) as { paths: Record<string, Record<string, { operationId: string; 'x-roles'?: string[] }>> };
const EXPECTED = new Map<string, readonly Role[]>(
  Object.values(contract.paths)
    .flatMap((item) => Object.values(item))
    .filter((o) => o['x-roles'] && o['x-roles'].join() !== 'public')
    .map((o) => [o.operationId, o['x-roles']!.flatMap((word) => WORDS[word] ?? [word as Role])]),
);

const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const db = new pg.Client({ connectionString: config.DATABASE_URL });
const all = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;

beforeAll(async () => {
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path = ${schema}`);
  for (const name of [
    '0004_idempotency_keys',
    '0002_outbox_and_consumed_events',
    '0005_users_and_login_events',
    '0006_service_catalogue',
    '0009_email_verification',
    '0011_password_reset',
    '0012_refresh_token_family',
    '0014_roles_and_permissions',
    '0017_user_mfa',
  ]) {
    await db.query(migration(name));
  }
});
afterAll(async () => {
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});

describe('the permission matrix', () => {
  const codes = Object.keys(PERMISSIONS) as PermissionCode[];
  // Fixed addresses first, so that `/a/{id}` does not answer for `/a/b`.
  const parameters = (code: PermissionCode) => PERMISSIONS[code][1].split('{').length;
  const ordered = [...codes].sort((a, b) => parameters(a) - parameters(b));
  const urlOf = (code: PermissionCode) =>
    `/api/v1${PERMISSIONS[code][1].replace(/\{\w+\}/g, 'x1')}`;

  let app: INestApplication;
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    // Every address of the contract, built or not, answering with its own name.
    @Controller()
    class Probe {}
    for (const code of ordered) {
      const [method, path] = PERMISSIONS[code];
      const handler = { value: () => ({ code }), configurable: true, writable: true };
      Object.defineProperty(Probe.prototype, code, handler);
      RequestMapping({
        method: RequestMethod[method],
        path: path.replace(/\{(\w+)\}/g, ':$1'),
      })(Probe.prototype, code, handler);
    }
    @Module({ controllers: [Probe] })
    class ProbeModule {}

    pool = createPool(address.href);
    app = await NestFactory.create(ProbeModule, { logger: false });
    applyApiConventions(app);
    app.useGlobalGuards(
      new PermissionGuard(
        {
          resolve: async (req) => {
            const role = (req as { headers: Record<string, string> }).headers['x-role'];
            if (role === undefined) return null;
            return { userId: randomUUID(), roles: role === 'none' ? [] : [role as Role] };
          },
        },
        new PgAccessStore(pool),
      ),
    );
    await app.listen(0);
  });
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  const send = (code: PermissionCode, role?: string, method: string = PERMISSIONS[code][0]) => {
    const agent = request(app.getHttpServer());
    const verb = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head';
    const call = agent[verb](urlOf(code));
    return role ? call.set('x-role', role) : call;
  };

  it('is seeded exactly as the contract says', async () => {
    const rows = await all(
      `SELECT p.code, p.method, p.path, ARRAY(SELECT g.role_code FROM role_permissions g
          WHERE g.permission_code = p.code) AS roles FROM permissions p`,
    );
    expect(rows.map((r) => r.code).sort()).toEqual([...EXPECTED.keys()].sort());
    expect([...codes].sort()).toEqual([...EXPECTED.keys()].sort());
    for (const row of rows) {
      expect([row.method, row.path], row.code).toEqual(PERMISSIONS[row.code as PermissionCode]);
      expect([...row.roles].sort(), row.code).toEqual([...EXPECTED.get(row.code)!].sort());
    }
    const roles = await all('SELECT code, is_staff FROM roles');
    expect(roles.map((r) => r.code).sort()).toEqual([...ROLES].sort());
    expect(
      roles
        .filter((r) => r.is_staff)
        .map((r) => r.code)
        .sort(),
    ).toEqual([...STAFF].sort());
  });

  // One test for each cell: every permission with every role.
  const cells = codes.flatMap((code) =>
    ROLES.map((role) => ({
      code,
      role,
      verdict: EXPECTED.get(code)?.includes(role) ? 'allows' : 'denies',
    })),
  );
  it.each(cells)('$verdict $role: $code', async ({ code, role, verdict }) => {
    const reply = await send(code, role);
    if (verdict === 'allows') {
      expect(reply.status).toBeLessThan(300);
      expect(reply.body).toEqual({ code });
    } else {
      expect(reply.status).toBe(403);
      expect(reply.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('refuses every address to someone who is not signed in', async () => {
    for (const code of codes) expect((await send(code)).status, code).toBe(401);
  });

  it('lets a signed-in user with no role use only the addresses open to anyone', async () => {
    const open = new Set(
      (await all('SELECT code FROM permissions WHERE any_signed_in')).map((r) => r.code),
    );
    expect(open.has('getMe')).toBe(true);
    for (const code of codes) {
      const { status } = await send(code, 'none');
      expect(status < 300, code).toBe(open.has(code));
    }
  });

  it('checks HEAD like GET', async () => {
    await send('getAdminStaff', 'customer', 'HEAD').expect(403);
    await send('getAdminStaff', undefined, 'HEAD').expect(401);
    await send('getAdminStaff', 'admin', 'HEAD').expect(200);
  });
});

describe('staff, roles and /me', () => {
  const mail = new InMemoryEmailSender();
  const texts = new InMemorySmsSender();
  const adminEmail = 'admin@example.com';
  let app: INestApplication;
  let admin: string;

  const api = (method: 'get' | 'post' | 'patch', path: string, token?: string) => {
    const call = request(app.getHttpServer())[method](`/api/v1${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const login = async (body: object) =>
    (
      await api('post', '/auth/login')
        .send({ password, ...body })
        .expect(200)
    ).body.accessToken as string;
  /** As a staff member signs in: password, then the authenticator app. */
  const staffLogin = async (body: object) => {
    const token = await login(body);
    await passSecondFactor(app, token);
    return token;
  };
  const invite = (body: object, key: string = randomUUID(), token = admin) =>
    api('post', '/admin/staff', token).set('Idempotency-Key', key).send(body);
  const setRoles = (userId: string, roles: string[], token = admin) =>
    api('patch', '/admin/staff', token).send({ userId, roles });
  const events = async () =>
    (await all(`SELECT payload FROM outbox_events WHERE type = 'role.changed' ORDER BY seq`)).map(
      (row) => row.payload,
    );
  const count = async (table: string) =>
    (await all(`SELECT count(*)::int AS n FROM ${table}`))[0].n as number;
  const state = async () => ({
    users: await count('users'),
    grants: await all('SELECT * FROM user_roles ORDER BY id'),
    events: await events(),
  });
  const codeFrom = (text: string) => /\b\d{8}\b/.exec(text)![0];

  beforeAll(async () => {
    app = await createApp(
      { ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined },
      undefined,
      undefined,
      undefined,
      mail,
      texts,
    );
    await app.init();
  });
  afterAll(() => app?.close());

  beforeEach(async () => {
    await db.query(`TRUNCATE idempotency_keys, refresh_tokens, verification_tokens, login_events,
      user_mfa, user_roles, users, outbox_events`);
    mail.sent.length = 0;
    texts.sent.length = 0;
    expect(await createFirstAdmin(address.href, { email: adminEmail, password })).toBe('created');
    admin = await staffLogin({ email: adminEmail });
  });

  /** Invites, then chooses a password with the code that was sent. */
  const join = async (email: string, roles: string[]) => {
    const { body } = await invite({ email, roles }).expect(200);
    await vi.waitFor(() => expect(mail.sent.at(-1)?.to).toBe(email));
    await api('post', '/auth/password/reset')
      .send({ email, code: codeFrom(mail.sent.at(-1)!.text), password })
      .expect(200);
    return { id: body.staff.id as string, token: await staffLogin({ email }) };
  };

  it('makes the first admin only once', async () => {
    const before = await state();
    const again = await createFirstAdmin(address.href, {
      email: 'second@example.com',
      password,
    });
    expect(again).toBe('admin_exists');
    expect(await state()).toEqual(before);
    expect(before.events).toEqual([
      expect.objectContaining({ changedBy: null, before: [], after: ['admin'] }),
    ]);
  });

  it('invites a staff member, who chooses a password and signs in with the roles', async () => {
    const { id, token } = await join('ops@example.com', ['support', 'ops']);
    expect(mail.sent[0]!.subject).toBe('Your Dynasty Metro staff account');
    const me = await api('get', '/me', token).expect(200);
    expect(me.body).toMatchObject({
      id,
      accountType: 'ops',
      email: 'ops@example.com',
      phone: null,
      roles: ['ops', 'support'],
    });
    expect(me.body.permissions).toContain('getAdminDispatch');
    expect(me.body.permissions).not.toContain('getAdminStaff');
  });

  it('invites by phone with a text message', async () => {
    await invite({ phone: '0712345678', roles: ['finance'] }).expect(200);
    await vi.waitFor(() => expect(texts.sent).toHaveLength(1));
    expect(texts.sent[0]!.to).toBe('+254712345678');
  });

  it('registers no staff account: they come only by invitation', async () => {
    await api('post', '/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send({ accountType: 'admin', email: 'x@example.com', password })
      .expect(400);
  });

  it('gives a registered account its own role', async () => {
    await api('post', '/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send({ accountType: 'rider', email: 'rider@example.com', password })
      .expect(200);
    const token = await login({ email: 'rider@example.com' });
    expect((await api('get', '/me', token).expect(200)).body.roles).toEqual(['rider']);
    await api('get', '/admin/staff', token).expect(403);
  });

  it('applies a role change to the next request of a token already held', async () => {
    const { id, token } = await join('staff@example.com', ['ops']);
    await api('get', '/admin/services', token).expect(403);
    await setRoles(id, ['admin']).expect(200);
    await api('get', '/admin/services', token).expect(200);
    expect((await api('get', '/me', token).expect(200)).body.roles).toEqual(['admin']);
    await setRoles(id, []).expect(200);
    await api('get', '/admin/services', token).expect(403);
    // Still signed in, with nothing to do.
    expect((await api('get', '/me', token).expect(200)).body.roles).toEqual([]);
  });

  it('enforces the table on the addresses of other modules', async () => {
    // Module 05 has its own admin check, which still passes: only the shared one can refuse.
    const grant = `role_code = 'admin' AND permission_code = 'getAdminServices'`;
    await api('get', '/admin/services', admin).expect(200);
    await db.query(`DELETE FROM role_permissions WHERE ${grant}`);
    try {
      await api('get', '/admin/services', admin).expect(403);
    } finally {
      await db.query(`INSERT INTO role_permissions VALUES ('admin', 'getAdminServices')`);
    }
    await api('get', '/admin/services', admin).expect(200);
  });

  it('audits every change: who, when, before and after', async () => {
    const adminId = (await api('get', '/me', admin).expect(200)).body.id as string;
    const { body } = await invite({ email: 'a@example.com', roles: ['ops'] }).expect(200);
    const userId = body.staff.id as string;
    await setRoles(userId, ['finance', 'support']).expect(200);
    await setRoles(userId, ['support']).expect(200);

    expect((await events()).slice(1)).toEqual([
      { userId, changedBy: adminId, before: [], after: ['ops'] },
      { userId, changedBy: adminId, before: ['ops'], after: ['finance', 'support'] },
      { userId, changedBy: adminId, before: ['finance', 'support'], after: ['support'] },
    ]);
    const history = await all(
      `SELECT role_code, granted_by, revoked_by, revoked_at IS NOT NULL AS revoked
         FROM user_roles WHERE user_id = $1 ORDER BY role_code`,
      [userId],
    );
    expect(history).toEqual([
      { role_code: 'finance', granted_by: adminId, revoked_by: adminId, revoked: true },
      { role_code: 'ops', granted_by: adminId, revoked_by: adminId, revoked: true },
      { role_code: 'support', granted_by: adminId, revoked_by: null, revoked: false },
    ]);
  });

  it('creates nothing extra when a request is sent twice', async () => {
    const body = { email: 'twice@example.com', roles: ['ops'] };
    const key = randomUUID();
    const first = await invite(body, key).expect(200);
    await vi.waitFor(() => expect(mail.sent).toHaveLength(1));
    const before = await state();

    const repeat = await invite(body, key).expect(200);
    expect(repeat.body).toEqual(first.body);
    expect(repeat.headers['idempotent-replayed']).toBe('true');
    await invite(body).expect(409);
    await invite({ ...body, roles: ['finance'] }, key).expect(409);
    await setRoles(first.body.staff.id, ['ops']).expect(200);

    expect(await state()).toEqual(before);
    expect(mail.sent).toHaveLength(1);
  });

  it('makes one change when the same change arrives several times at once', async () => {
    const { body } = await invite({ email: 'race@example.com', roles: ['ops'] }).expect(200);
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => setRoles(body.staff.id, ['finance'])),
    );
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await events()).toHaveLength(3);
    expect(await count('user_roles')).toBe(3);
  });

  it('lists staff only, in pages, and the roles', async () => {
    await invite({ email: 'b@example.com', roles: ['ops'] }).expect(200);
    await api('post', '/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send({ accountType: 'customer', email: 'c@example.com', password })
      .expect(200);
    const list = await api('get', '/admin/staff?pageSize=1&page=2', admin).expect(200);
    expect(list.body.page).toEqual({ page: 2, pageSize: 1, total: 2 });
    expect(list.body.data).toEqual([
      expect.objectContaining({ email: 'b@example.com', status: 'active', roles: ['ops'] }),
    ]);
    expect(JSON.stringify(list.body)).not.toMatch(/password|scrypt/i);

    const roles = await api('get', '/admin/roles', admin).expect(200);
    expect(roles.body.data.map((r: { code: string }) => r.code).sort()).toEqual([...ROLES].sort());
    const ops = roles.body.data.find((r: { code: string }) => r.code === 'ops');
    expect(ops.isStaff).toBe(true);
    expect(ops.permissions).toContain('getAdminDispatch');
  });

  it.each([
    ['nothing', {}],
    ['no roles', { email: 'n@example.com' }],
    ['an empty list of roles', { email: 'n@example.com', roles: [] }],
    ['a role that is not staff', { email: 'n@example.com', roles: ['customer'] }],
    ['an unknown role', { email: 'n@example.com', roles: ['owner'] }],
    ['a role twice', { email: 'n@example.com', roles: ['ops', 'ops'] }],
    ['no email or phone', { roles: ['ops'] }],
    ['a bad email', { email: 'nope', roles: ['ops'] }],
    ['a password', { email: 'n@example.com', roles: ['ops'], password }],
  ])('refuses an invitation with %s', async (_name, body) => {
    const before = await state();
    const reply = await invite(body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(await state()).toEqual(before);
  });

  it('refuses other bad input', async () => {
    const before = await state();
    await api('post', '/admin/staff', admin)
      .send({ email: 'k@example.com', roles: ['ops'] })
      .expect(400);
    await setRoles('not-an-id', ['ops']).expect(400);
    await setRoles(randomUUID(), ['customer']).expect(400);
    await api('patch', '/admin/staff', admin).send({ userId: randomUUID() }).expect(400);
    await api('get', '/admin/staff?pageSize=101', admin).expect(400);
    await api('get', '/admin/staff?role=ops', admin).expect(400);
    await api('get', '/admin/roles?x=1', admin).expect(400);
    await setRoles(randomUUID(), ['ops']).expect(404);
    expect(await state()).toEqual(before);
  });

  it('does not treat a customer as staff', async () => {
    const { body } = await api('post', '/auth/register')
      .set('Idempotency-Key', randomUUID())
      .send({ accountType: 'customer', email: 'c@example.com', password })
      .expect(200);
    await setRoles(body.user.id, ['admin']).expect(404);
    // Nor can an invitation take over the account.
    await invite({ email: 'c@example.com', roles: ['admin'] }).expect(409);
    expect(
      await all('SELECT role_code FROM user_roles WHERE user_id = $1', [body.user.id]),
    ).toEqual([{ role_code: 'customer' }]);
  });

  it('refuses people without permission, and changes nothing', async () => {
    const ops = await join('o@example.com', ['ops']);
    const before = await state();
    for (const [token, status] of [
      [undefined, 401],
      ['not-a-token', 401],
      [ops.token, 403],
    ] as const) {
      await api('get', '/admin/staff', token).expect(status);
      await api('get', '/admin/roles', token).expect(status);
      await api('post', '/admin/staff', token)
        .set('Idempotency-Key', randomUUID())
        .send({ email: 'evil@example.com', roles: ['admin'] })
        .expect(status);
      await api('patch', '/admin/staff', token)
        .send({ userId: ops.id, roles: ['admin'] })
        .expect(status);
    }
    await api('get', '/me').expect(401);
    expect(await state()).toEqual(before);
  });

  it('saves nothing when a change cannot be completed', async () => {
    const { body } = await invite({ email: 'h@example.com', roles: ['ops'] }).expect(200);
    const before = await state();
    await db.query('ALTER TABLE outbox_events ADD CONSTRAINT no_events CHECK (false) NOT VALID');
    try {
      await setRoles(body.staff.id, ['finance']).expect(500);
      await invite({ email: 'i@example.com', roles: ['ops'] }).expect(500);
    } finally {
      await db.query('ALTER TABLE outbox_events DROP CONSTRAINT no_events');
    }
    expect(await state()).toEqual(before);
  });
});

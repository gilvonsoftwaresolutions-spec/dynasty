import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createEnvelope, InMemoryEmailSender, InMemorySmsSender } from '@dm/contracts';
import { createFirstAdmin } from '@dm/m01-identity-access';
import {
  createActivityReader,
  createAuditConsumer,
  recordActivity,
  recordAudit,
} from '@dm/m21-reporting-audit';
import { createPool, deliverEvent, inTransaction, loadConfig } from '@dm/platform';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../src/create-app.js';
import { passSecondFactor } from './second-factor.js';

// Needs PostgreSQL. Works in its own throw-away schema, so it never touches existing data.
// The log cannot be emptied, so each test looks only at what it made.
const config = loadConfig();
const schema = `test_audit_${process.pid}`;
const address = new URL(config.DATABASE_URL);
address.searchParams.set('options', `-c search_path=${schema}`);
const password = 'correct horse';

const migration = (name: string) =>
  readFileSync(new URL(`../../../db/migrations/${name}.sql`, import.meta.url), 'utf8');

const db = new pg.Client({ connectionString: config.DATABASE_URL });
const all = async (sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows;
let pool: pg.Pool;

/** An event sent before the log existed, and copied by the migration. */
const old = {
  id: randomUUID(),
  userId: randomUUID(),
  changedBy: randomUUID(),
};

beforeAll(async () => {
  await db.connect();
  await db.query(`CREATE SCHEMA ${schema}`);
  await db.query(`SET search_path = ${schema}`);
  for (const name of [
    '0002_outbox_and_consumed_events',
    '0004_idempotency_keys',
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
  await db.query(
    `INSERT INTO outbox_events (id, type, version, occurred_at, payload, published_at)
     VALUES ($1, 'role.changed', 1, '2026-01-05T10:00:00Z', $2, now())`,
    [
      old.id,
      JSON.stringify({
        userId: old.userId,
        changedBy: old.changedBy,
        before: [],
        after: ['ops'],
      }),
    ],
  );
  await db.query(migration('0018_audit_and_activity_log'));
  pool = createPool(address.href);
});
afterAll(async () => {
  await pool?.end();
  await db.query(`DROP SCHEMA ${schema} CASCADE`);
  await db.end();
});

const auditOf = (entityId: string) =>
  all('SELECT * FROM audit_log WHERE entity_id = $1 ORDER BY occurred_at, seq', [entityId]);
const activityOf = (userId: string) =>
  all('SELECT * FROM activity_log WHERE user_id = $1 ORDER BY occurred_at, seq', [userId]);
const deliver = (event: unknown) => deliverEvent(pool, [createAuditConsumer()], event);
const save = (entry: Parameters<typeof recordAudit>[1]) =>
  inTransaction(pool, (tx) => recordAudit(tx, entry));
const entry = () => ({
  actorId: randomUUID(),
  action: 'thing.changed',
  entityType: 'thing',
  entityId: randomUUID(),
});

describe('capture', () => {
  it('copies events sent before the log existed, once', async () => {
    const rows = await auditOf(old.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_id: old.changedBy,
      action: 'role.changed',
      before: { roles: [] },
      after: { roles: ['ops'] },
      source_id: old.id,
    });

    await deliver(
      createEnvelope({
        id: old.id,
        type: 'role.changed',
        occurredAt: '2026-01-05T10:00:00Z',
        payload: { userId: old.userId, changedBy: old.changedBy, before: [], after: ['ops'] },
      }),
    );
    expect(await auditOf(old.userId)).toHaveLength(1);
  });

  it('the migration and the consumer write the same entries', async () => {
    const userId = randomUUID();
    const requestId = randomUUID();
    const staffId = randomUUID();
    const request_ = { requestId, customerId: userId, serviceType: 'parcel', amount: 500 };
    const events = (
      [
        ['user.registered', { userId, accountType: 'customer' }],
        ['user.email_verified', { userId }],
        ['user.phone_verified', { userId }],
        ['user.password_changed', { userId }],
        ['role.changed', { userId, changedBy: null, before: ['ops'], after: [] }],
        ['session.revoked', { userId, sessionId: randomUUID() }],
        ['request.created', request_],
        ['request.confirmed', { ...request_, from: 'pending', to: 'confirmed' }],
        [
          'request.status_changed',
          { ...request_, from: 'pending', to: 'confirmed', changedBy: staffId },
        ],
      ] as const
    ).map(([type, payload], second) =>
      createEnvelope({
        id: randomUUID(),
        type,
        occurredAt: `2026-02-01T10:00:0${second}.000Z`,
        payload: { ...payload },
        correlationId: 'req-1',
      }),
    );
    const read = async () => {
      const ids = events.map((e) => e.id);
      return {
        audit: await all(
          `SELECT occurred_at, actor_id, action, entity_type, entity_id, before, after,
                  correlation_id, source_id
             FROM audit_log WHERE source_id = ANY($1) ORDER BY occurred_at`,
          [ids],
        ),
        activity: await all(
          `SELECT occurred_at, user_id, action, entity_type, entity_id, details, source_id
             FROM activity_log WHERE source_id = ANY($1) ORDER BY occurred_at`,
          [ids],
        ),
      };
    };

    // What the migration writes, in a schema of its own.
    await db.query(`CREATE SCHEMA ${schema}_copy`);
    let copied;
    try {
      await db.query(`SET search_path = ${schema}_copy`);
      await db.query(migration('0002_outbox_and_consumed_events'));
      for (const e of events) {
        await db.query(
          `INSERT INTO outbox_events (id, type, version, occurred_at, correlation_id, payload)
           VALUES ($1, $2, 1, $3, $4, $5)`,
          [e.id, e.type, e.occurredAt, e.correlationId, JSON.stringify(e.payload)],
        );
      }
      await db.query(migration('0018_audit_and_activity_log'));
      copied = await read();
    } finally {
      await db.query(`SET search_path = ${schema}`);
      await db.query(`DROP SCHEMA ${schema}_copy CASCADE`);
    }

    for (const e of events) await deliver(e);
    const consumed = await read();
    expect(consumed.audit).toHaveLength(8);
    expect(consumed.activity).toHaveLength(6);
    expect(consumed).toEqual(copied);
  });

  it('the same event delivered twice, also at the same moment, is recorded once', async () => {
    const userId = randomUUID();
    const event = createEnvelope({
      id: randomUUID(),
      type: 'user.password_changed',
      occurredAt: new Date().toISOString(),
      payload: { userId },
    });
    await Promise.all([deliver(event), deliver(event)]);
    await deliver(event);
    expect(await auditOf(userId)).toHaveLength(1);
    expect(await activityOf(userId)).toHaveLength(1);
  });

  it('records a source once, and nothing when the change is rolled back', async () => {
    const once = { ...entry(), sourceId: randomUUID() };
    expect(await save(once)).toBe(true);
    expect(await save(once)).toBe(false);
    expect(await auditOf(once.entityId)).toHaveLength(1);

    const lost = entry();
    await expect(
      inTransaction(pool, async (tx) => {
        await recordAudit(tx, lost);
        throw new Error('the change failed');
      }),
    ).rejects.toThrow('the change failed');
    expect(await auditOf(lost.entityId)).toEqual([]);
  });

  it('stores before and after values without the secrets', async () => {
    const made = entry();
    await save({
      ...made,
      before: { name: 'Jane', password: 'old-secret', active: true },
      after: { nested: { refreshToken: 'new-secret' }, active: false },
    });
    const [row] = await auditOf(made.entityId);
    expect(row.before).toEqual({ name: '[masked]', password: '[masked]', active: true });
    expect(row.after).toEqual({ nested: { refreshToken: '[masked]' }, active: false });
    expect(JSON.stringify(row)).not.toContain('secret');
  });
});

describe('append-only', () => {
  it.each(['audit_log', 'activity_log'])('%s refuses change and removal', async (table) => {
    const made = entry();
    await inTransaction(pool, async (tx) => {
      await recordAudit(tx, made);
      await recordActivity(tx, { ...made, userId: made.actorId });
    });
    for (const statement of [
      `UPDATE ${table} SET action = 'x'`,
      `DELETE FROM ${table}`,
      `TRUNCATE ${table}`,
    ]) {
      await expect(db.query(statement)).rejects.toThrow('can only be added to');
    }
  });
});

describe('activity history', () => {
  it('returns only the asked user’s entries, newest first, in pages', async () => {
    const userId = randomUUID();
    for (const [day, owner] of [
      [1, userId],
      [2, userId],
      [3, randomUUID()],
    ] as const) {
      await inTransaction(pool, (tx) =>
        recordActivity(tx, {
          userId: owner,
          action: 'thing.done',
          entityType: 'thing',
          entityId: `day-${day}`,
          occurredAt: `2026-03-0${day}T00:00:00Z`,
        }),
      );
    }
    const reader = createActivityReader(address.href);
    try {
      const first = await reader.list(userId, { page: 1, pageSize: 1, offset: 0 });
      expect(first.total).toBe(2);
      expect(first.entries.map((e) => e.entityId)).toEqual(['day-2']);
    } finally {
      await reader.close();
    }
  });
});

// The application as in production: real tokens, permission check and second factor.
describe('GET /admin/audit', () => {
  let app: INestApplication;
  let admin: { access: string; id: string };

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const search = (query: Record<string, string | number> = {}, access = admin.access) =>
    request(app.getHttpServer())
      .get('/api/v1/admin/audit')
      .query(query)
      .set('Authorization', `Bearer ${access}`);
  const signIn = async (email: string) =>
    (await post('/auth/login', { email, password }).expect(200)).body as {
      accessToken: string;
      user: { id: string };
    };

  beforeAll(async () => {
    app = await createApp(
      { ...config, DATABASE_URL: address.href, RATE_LIMIT_DEFAULT: undefined },
      undefined,
      undefined,
      undefined,
      new InMemoryEmailSender(),
      new InMemorySmsSender(),
    );
    await app.init();
    await createFirstAdmin(address.href, { email: 'audit-admin@example.com', password });
    const signedIn = await signIn('audit-admin@example.com');
    admin = { access: signedIn.accessToken, id: signedIn.user.id };
  });
  afterAll(() => app?.close());

  it('refuses an admin who has not given the second factor', async () => {
    await search().expect(403);
    await passSecondFactor(app, admin.access);
    await search().expect(200);
  });

  it('refuses no token, a false token and a customer', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/audit').expect(401);
    await search({}, 'not-a-token').expect(401);
    await post('/auth/register', {
      accountType: 'customer',
      email: 'audit-customer@example.com',
      password,
    }).expect(200);
    const customer = await signIn('audit-customer@example.com');
    await search({}, customer.accessToken).expect(403);
  });

  it('refuses bad input', async () => {
    const bad: Record<string, string>[] = [
      { entityId: 'a\0b' },
      { action: "x'; --" },
      { pageSize: '1000' },
    ];
    for (const query of bad) {
      const reply = await search(query).expect(400);
      expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('finds what a real registration announced', async () => {
    const registered = await post('/auth/register', {
      accountType: 'customer',
      email: 'audit-second@example.com',
      password,
    }).expect(200);
    const userId = (registered.body as { user: { id: string } }).user.id;
    const { rows } = await db.query(
      `SELECT id, type, version, occurred_at, payload FROM outbox_events
        WHERE payload->>'userId' = $1`,
      [userId],
    );
    for (const row of rows) {
      await deliver({
        id: row.id,
        type: row.type,
        version: row.version,
        occurredAt: (row.occurred_at as Date).toISOString(),
        payload: row.payload,
      });
    }
    const reply = await search({ entityId: userId, action: 'user.registered' }).expect(200);
    expect(reply.body.page.total).toBe(1);
    expect(reply.body.data[0]).toMatchObject({
      actorId: userId,
      entityType: 'user',
      after: { accountType: 'customer' },
      before: null,
    });
    expect(JSON.stringify(reply.body)).not.toContain('audit-second@example.com');
  });

  it('filters, orders newest first and pages; asking twice changes nothing', async () => {
    const actorId = randomUUID();
    const entityId = randomUUID();
    for (const day of [1, 2, 3]) {
      await save({
        ...entry(),
        actorId,
        entityId,
        after: { day },
        occurredAt: `2026-04-0${day}T12:00:00Z`,
      });
    }
    await save(entry());
    const days = async (query: Record<string, string | number>) =>
      (await search(query).expect(200)).body.data.map(
        (e: { after: { day: number } }) => e.after.day,
      );

    expect(await days({ actorId })).toEqual([3, 2, 1]);
    expect(await days({ entityType: 'thing', entityId, pageSize: 2, page: 2 })).toEqual([1]);
    // Both ends are included, and an offset is understood.
    expect(
      await days({ actorId, from: '2026-04-02T15:00:00+03:00', to: '2026-04-03T12:00:00Z' }),
    ).toEqual([3, 2]);
    expect(await days({ actorId, action: 'other.action' })).toEqual([]);
    expect(await days({ entityId: "x' OR '1'='1" })).toEqual([]);

    const count = () => all('SELECT count(*) FROM audit_log');
    const before = await count();
    const [first, second] = [await search({ actorId }), await search({ actorId })];
    expect(second.body).toEqual(first.body);
    expect(await count()).toEqual(before);
  });
});

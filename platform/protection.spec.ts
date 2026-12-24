import 'reflect-metadata';
import { createHash } from 'node:crypto';
import {
  Body,
  CanActivate,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DomainError, InMemoryIdempotencyStore } from '@dm/contracts';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { applyApiConventions } from './http.js';
import { Idempotent } from './idempotency.js';
import { applyRequestProtection, ProtectionModule, type ProtectionOptions } from './protection.js';
import { RateLimit, type RateCounter } from './rate-limit.js';
import { ZodPipe } from './validation.js';

let created = 0;

// Stands in for a sign-in check.
@Injectable()
class SignedIn implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (!req.headers['x-user']) throw new DomainError('FORBIDDEN', 'No');
    req.caller = { userId: req.headers['x-user'] };
    return true;
  }
}

// Exists only in this test.
@Controller('things')
class ThingsController {
  @Post()
  @UseGuards(SignedIn)
  @Idempotent()
  create(@Body(new ZodPipe(z.strictObject({ name: z.string().min(1) }))) body: unknown) {
    return { id: ++created, ...(body as object) };
  }

  @Post('secret')
  @Idempotent({ slowFingerprint: true })
  secret() {
    return { id: ++created };
  }

  @Get('limited')
  @RateLimit({ limit: 2, windowSeconds: 60 })
  limited() {
    return {};
  }

  @Get('open')
  @RateLimit(false)
  open() {
    return {};
  }

  @Get('plain')
  plain() {
    return {};
  }
}

@Module({ controllers: [ThingsController], providers: [SignedIn] })
class ThingsModule {}

function memoryCounter(): RateCounter {
  const counts = new Map<string, number>();
  return {
    hit: async (key) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { count: counts.get(key)!, resetSeconds: 60 };
    },
  };
}

async function start(options: Partial<ProtectionOptions> = {}): Promise<INestApplication> {
  @Module({
    imports: [
      ProtectionModule.register({
        databaseUrl: '',
        redisUrl: '',
        counter: memoryCounter(),
        store: new InMemoryIdempotencyStore(),
        ...options,
      }),
      ThingsModule,
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false });
  applyApiConventions(app);
  applyRequestProtection(app);
  await app.init();
  return app;
}

describe('request protection', () => {
  let app: INestApplication;
  beforeEach(async () => {
    created = 0;
    app = await start();
  });
  afterEach(() => app.close());

  const http = () => request(app.getHttpServer());
  const post = (key: string, body: object, user = 'u1') =>
    http().post('/api/v1/things').set('x-user', user).set('Idempotency-Key', key).send(body);

  it('limits a route and says when to try again', async () => {
    await http().get('/api/v1/things/limited').expect(200);
    await http().head('/api/v1/things/limited').expect(200);
    const refused = await http().get('/api/v1/things/limited').expect(429);
    expect(refused.headers['retry-after']).toBe('60');
    expect(refused.body.error.message).toBe('Too many requests. Try again later');
  });

  it('lets settings override the default and the code', async () => {
    await app.close();
    const one = { limit: 1, windowSeconds: 60 };
    app = await start({
      limits: { default: one, routes: { 'GET /api/v1/things/limited': one } },
    });
    for (const path of ['limited', 'plain']) {
      await http().get(`/api/v1/things/${path}`).expect(200);
      await http().get(`/api/v1/things/${path}`).expect(429);
    }
    for (let i = 0; i < 3; i++) await http().get('/api/v1/things/open').expect(200);
  });

  it('allows requests when the counter is unavailable', async () => {
    await app.close();
    app = await start({ counter: { hit: () => Promise.reject(new Error('down')) } });
    await http().get('/api/v1/things/limited').expect(200);
  });

  it('creates once however often the same request is sent', async () => {
    const first = await post('k1', { name: 'a' }).expect(201);
    const again = await post('k1', { name: 'a' }).expect(201);
    expect(again.body).toEqual(first.body);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(created).toBe(1);
    expect((await post('k1', { name: 'b' }).expect(409)).body.error.code).toBe('CONFLICT');
    await post('k1', { name: 'a' }, 'u2').expect(201);
    expect(created).toBe(2);
  });

  it('stores only a slow, salted fingerprint of a body holding a password', async () => {
    const seen: string[] = [];
    const fake = new InMemoryIdempotencyStore();
    await app.close();
    app = await start({
      store: {
        execute: (scope, key, operation, fingerprint) => {
          seen.push(fingerprint!);
          return fake.execute(scope, key, () => operation(), fingerprint);
        },
      },
    });
    const send = (key: string, password: string) =>
      http().post('/api/v1/things/secret').set('Idempotency-Key', key).send({ password });
    await send('a', 'one').expect(201);
    await send('a', 'one').expect(201);
    await send('a', 'two').expect(409);
    await send('b', 'one').expect(201);
    const fast = createHash('sha256')
      .update('{"body":{"password":"one"},"params":{},"query":{}}')
      .digest('hex');
    expect(seen[0]).toBe(seen[1]);
    expect(seen).not.toContain(fast);
    // Salted with the key, so equal passwords do not look alike.
    expect(seen[3]).not.toBe(seen[0]);
    expect(created).toBe(2);
  });

  it('refuses people without permission and bad input, creating nothing', async () => {
    await http().post('/api/v1/things').set('Idempotency-Key', 'k').send({ name: 'a' }).expect(403);
    await http().post('/api/v1/things').set('x-user', 'u1').send({ name: 'a' }).expect(400);
    await post('k2', { name: '' }).expect(400);
    await post('k2', { name: 'a', extra: 1 }).expect(400);
    await post('k2', { name: 'a\0' }).expect(400);
    let deep: object = {};
    for (let i = 0; i < 40; i++) deep = { deep };
    await post('k2', deep).expect(400);
    expect(created).toBe(0);
    // A refused attempt does not use up the key.
    await post('k2', { name: 'a' }).expect(201);
  });
});

describe('rate limit settings', () => {
  const env = {
    APP_ENV: 'test',
    DATABASE_URL: 'postgres://u:example@localhost/db',
    REDIS_URL: 'redis://localhost:6379',
  };

  it('are optional, and read when given', () => {
    expect(loadConfig(env).RATE_LIMIT_DEFAULT).toBeUndefined();
    const config = loadConfig({
      ...env,
      RATE_LIMIT_DEFAULT: '5/10',
      RATE_LIMIT_ROUTES: '{"GET /api/v1/a":"off","POST /api/v1/b":"1/2"}',
    });
    expect(config.RATE_LIMIT_DEFAULT).toEqual({ limit: 5, windowSeconds: 10 });
    expect(config.RATE_LIMIT_ROUTES).toEqual({
      'GET /api/v1/a': false,
      'POST /api/v1/b': { limit: 1, windowSeconds: 2 },
    });
  });

  it.each([
    ['RATE_LIMIT_DEFAULT', '5'],
    ['RATE_LIMIT_DEFAULT', '0/10'],
    ['RATE_LIMIT_ROUTES', 'nope'],
    ['RATE_LIMIT_ROUTES', '{"/a":"1/2"}'],
    ['RATE_LIMIT_ROUTES', '{"GET /api/v1/a":"fast"}'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => loadConfig({ ...env, [name]: value })).toThrow(name);
  });
});

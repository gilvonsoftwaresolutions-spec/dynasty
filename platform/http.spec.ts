// Contract test for the error shape and the page shape (task 221).
import 'reflect-metadata';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  Module,
  Post,
  Query,
  UnauthorizedException,
  type INestApplication,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DomainError, ERROR_CODES, isErrorCode, type ErrorCode } from '@dm/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyApiConventions } from './http.js';
import { PageQueryPipe, toPage, type PageParams } from './pagination.js';

let thrown: unknown;

// Routes that exist only inside this test.
@Controller('probe')
class ProbeController {
  @Get('throw')
  fail(): never {
    throw thrown;
  }

  @Get('list')
  list(@Query(new PageQueryPipe()) params: PageParams) {
    const all = Array.from({ length: 45 }, (_, i) => i + 1);
    return toPage(all.slice(params.offset, params.offset + params.pageSize), all.length, params);
  }

  @Post('echo')
  echo(@Body() body: unknown) {
    return body;
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('API conventions', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    Logger.overrideLogger(false);
    app = await NestFactory.create(ProbeModule, { logger: false });
    applyApiConventions(app);
    await app.init();
  });
  afterAll(() => app.close());

  const STATUS: [ErrorCode, number][] = [
    ['VALIDATION_FAILED', 400],
    ['NOT_SIGNED_IN', 401],
    ['FORBIDDEN', 403],
    ['NOT_FOUND', 404],
    ['INVALID_STATE', 409],
    ['QUOTE_EXPIRED', 409],
    ['SERVICE_INACTIVE', 409],
    ['PRICING_NOT_CONFIGURED', 409],
    ['CONFLICT', 409],
    ['OUT_OF_SERVICE_AREA', 422],
    ['INTERNAL_ERROR', 500],
  ];

  it('has a status for every error code', () => {
    expect(STATUS.map(([code]) => code).sort()).toEqual([...ERROR_CODES].sort());
  });

  it.each(STATUS)('answers %s with %i', async (code, status) => {
    thrown = new DomainError(code, 'why', { id: '7' });
    const res = await http().get('/api/v1/probe/throw').expect(status);
    expect(res.body).toEqual({ error: { code, message: 'why', details: { id: '7' } } });
  });

  it.each([
    [new UnauthorizedException(), 401, 'NOT_SIGNED_IN'],
    [new ForbiddenException('secret reason'), 403, 'FORBIDDEN'],
  ])('gives framework refusals the same shape', async (error, status, code) => {
    thrown = error;
    const res = await http().get('/api/v1/probe/throw').expect(status);
    expect(res.body).toEqual({ error: { code, message: expect.any(String) } });
    expect(res.text).not.toContain('secret reason');
  });

  it('hides what went wrong inside, in the answer and in the log', async () => {
    const log = vi.spyOn(Logger.prototype, 'error');
    thrown = new Error('password of jane@example.com');
    const res = await http().get('/api/v1/probe/throw').expect(500);
    expect(res.body).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' },
    });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('jane@example.com');
    log.mockRestore();
  });

  it('refuses broken JSON and oversized bodies in the same shape', async () => {
    const send = (body: string) =>
      http().post('/api/v1/probe/echo').set('Content-Type', 'application/json').send(body);
    for (const [body, status] of [
      ['{"phone": ', 400],
      [JSON.stringify({ text: 'x'.repeat(200_000) }), 413],
    ] as const) {
      const res = await send(body).expect(status);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(isErrorCode(res.body.error.code)).toBe(true);
    }
  });

  it('serves addresses only under /api/v1', async () => {
    await http().get('/api/v1/probe/list').expect(200);
    for (const path of ['/probe/list', '/api/probe/list', '/api/v2/probe/list', '/api/v1/nope']) {
      const res = await http().get(path).expect(404);
      expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
  });

  it('pages a long list, with defaults', async () => {
    const first = await http().get('/api/v1/probe/list').expect(200);
    expect(first.body.page).toEqual({ page: 1, pageSize: 20, total: 45 });
    expect(first.body.data).toHaveLength(20);

    const last = await http().get('/api/v1/probe/list?page=3&pageSize=20').expect(200);
    expect(last.body.data).toEqual([41, 42, 43, 44, 45]);

    const past = await http().get('/api/v1/probe/list?page=9').expect(200);
    expect(past.body.data).toEqual([]);
  });

  it.each(['page=0', 'page=-1', 'page=1.5', 'page=abc', 'page=', 'page=1&page=2', 'pageSize=101'])(
    'refuses %s',
    async (query) => {
      const res = await http().get(`/api/v1/probe/list?${query}`).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.error.details.fields)).toHaveLength(1);
    },
  );
});

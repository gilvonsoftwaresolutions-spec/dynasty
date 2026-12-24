// Task 223: request id carried through, private data masked, alerts sent once.
import 'reflect-metadata';
import { Body, Controller, Logger, Module, Post, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAlerter } from './alerts.js';
import { currentRequestId } from './context.js';
import { applyApiConventions } from './http.js';
import { JsonLogger } from './logger.js';
import { mask, MASK, maskText } from './masking.js';
import { Monitor } from './monitor.js';

describe('masking', () => {
  it.each([
    'jane.doe@example.com',
    '0712345678',
    '0112 345 678',
    '+254712345678',
    '254-712-345-678',
    '+14155550123',
    'Bearer abc.def-123',
    'eyJhbGci.eyJzdWIi.sig_1',
    'password=hunter2',
    'postgres://app:hunter2@db:5432/x', // secret-scan: allow
  ])('hides %s inside text', (secret) => {
    const out = maskText(`before ${secret} after`);
    expect(out).toContain(MASK);
    expect(out).not.toMatch(/jane|712|345 678|4155550123|abc\.def|eyJ|hunter2/);
  });

  it('leaves ids, times and amounts alone', () => {
    const text = '3f2b8c1e-0712-4e6f-9b7a-071234567890 at 1766400000000 amount 1500';
    expect(maskText(text)).toBe(text);
  });

  it('hides private fields at any depth without changing the original', () => {
    const input = {
      orderId: 'o1',
      user: { phoneNumber: 712345678, full_name: 'Jane', Password: 'x', tokens: ['t'] },
      list: [{ lat: -1.29, lng: 36.82, national_id: '1234' }],
    };
    expect(mask(input)).toEqual({
      orderId: 'o1',
      user: { phoneNumber: MASK, full_name: MASK, Password: MASK, tokens: MASK },
      list: [{ lat: MASK, lng: MASK, national_id: MASK }],
    });
    expect(input.user.full_name).toBe('Jane');
  });

  it('copes with loops and drops error messages', () => {
    const loop: Record<string, unknown> = { error: new Error('Jane Doe') };
    loop['self'] = loop;
    expect(mask(loop)).toEqual({ error: { error: 'Error' }, self: '[circular]' });
  });
});

@Controller('probe')
class ProbeController {
  @Post('echo')
  async echo(@Body() body: unknown) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    new Logger('Probe').log('Got it', body as Record<string, unknown>);
    return { requestId: currentRequestId() };
  }

  @Post('boom')
  boom(): never {
    throw new TypeError('secret of jane@example.com');
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('requests and alerts', () => {
  let app: INestApplication;
  const lines: string[] = [];
  const alerts = vi.fn(async () => {});
  const entries = () => lines.map((line) => JSON.parse(line));
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    Logger.overrideLogger(new JsonLogger('api', false, (line) => lines.push(line)));
    app = await NestFactory.create(ProbeModule);
    applyApiConventions(app, { send: alerts });
    await app.init();
  });
  beforeEach(() => void (lines.length = 0));
  afterAll(() => app.close());

  it('carries one request id from the header to the logs and the answer', async () => {
    const id = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
    const res = await http()
      .post('/api/v1/probe/echo?phone=0712345678')
      .set('X-Request-Id', id)
      .send({ phone: '0712345678', note: 'mail jane@example.com' })
      .expect(201);
    expect(res.headers['x-request-id']).toBe(id);
    expect(res.body.requestId).toBe(id);
    await vi.waitFor(() => expect(lines).toHaveLength(2));
    expect(entries().map((e) => e.requestId)).toEqual([id, id]);
    expect(entries()[1].data).toMatchObject({ route: '/api/v1/probe/echo', status: 201 });
    expect(lines.join('')).not.toMatch(/0712345678|jane@/);
  });

  it('replaces a request id that is not a UUID', async () => {
    const res = await http().post('/api/v1/probe/echo').set('X-Request-Id', '0712345678');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body.requestId).toBe(res.headers['x-request-id']);
  });

  it('gives even a wrong address a request id', async () => {
    const res = await http().get('/nothing').expect(404);
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('alerts on a server error without private data', async () => {
    await http().post('/api/v1/probe/boom').expect(500);
    expect(alerts).toHaveBeenCalledWith('api-error:TypeError', expect.any(String), {
      error: 'TypeError',
      requestId: expect.any(String),
    });
    expect(lines.join('')).not.toContain('jane@');
  });

  it('sends one alert for a repeat, masked, and retries if sending failed', async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue(new Response('ok'));
    const alerter = createAlerter({
      service: 'api',
      environment: 'test',
      webhookUrl: 'https://hooks.example.test/x',
      post,
    });
    await alerter.send('k', 'Broken', { phone: '0712345678' });
    await alerter.send('k', 'Broken', { phone: '0712345678' });
    await alerter.send('k', 'Broken');
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0]![1].body).not.toContain('0712345678');
  });

  it('alerts for a check that fails, throws or hangs, and not for a healthy one', async () => {
    const send = vi.fn(async () => {});
    const check = (name: string, healthy: () => Promise<boolean>) => ({
      name,
      message: name,
      healthy,
    });
    await new Monitor(
      [
        check('ok', async () => true),
        check('false', async () => false),
        check('throws', async () => Promise.reject(new Error())),
        check('hangs', () => new Promise(() => {})),
      ],
      { send },
      { timeoutMs: 20 },
    ).runOnce();
    expect(send.mock.calls.map((call) => (call as unknown[])[0]).sort()).toEqual([
      'false',
      'hangs',
      'throws',
    ]);
  });
});

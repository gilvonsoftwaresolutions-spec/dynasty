// The real API follows the Module 22 conventions. Needs no database or Redis.
import type { INestApplication } from '@nestjs/common';
import type { AppConfig } from '@dm/platform';
import request from 'supertest';
import { createApp } from './create-app.js';

describe('createApp', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp({ CORS_ORIGINS: [] } as unknown as AppConfig);
    await app.init();
  });
  afterAll(() => app.close());

  it('serves health under /api/v1', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200, { status: 'ok' });
  });

  it.each(['/health', '/api/v1/unknown'])('answers %s with the common error', async (path) => {
    await request(app.getHttpServer())
      .get(path)
      .expect(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  });

  it.each(['staging', 'production'])(
    'does not start on %s without a signing secret',
    async (env) => {
      const config = { APP_ENV: env, CORS_ORIGINS: [] } as unknown as AppConfig;
      await expect(createApp(config)).rejects.toThrow('AUTH_TOKEN_SECRET');
    },
  );
});

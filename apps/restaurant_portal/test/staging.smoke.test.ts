// Talks to a real server. Skipped unless one is named:
//
//   STAGING_API_URL=https://api.YOUR-DOMAIN/api/v1 STAGING_WEB_ORIGIN=https://restaurant.YOUR-DOMAIN \
//     pnpm --filter restaurant_portal test
//
// To also check an account, add STAGING_ACCESS_TOKEN and STAGING_REFRESH_TOKEN of a restaurant
// account. Renewing uses up the refresh token, so make new ones for the next run.
import { describe, expect, it } from 'vitest';
import { parseApiUrl } from '@/shared/config/api-url';
import { createSession } from '@/shared/session/create-session';
import { BrowserTokenStore } from '@/shared/session/token-store';
import { memoryStorage } from './support/fakes';

const { STAGING_API_URL, STAGING_WEB_ORIGIN, STAGING_ACCESS_TOKEN, STAGING_REFRESH_TOKEN } =
  process.env;

const session = () => {
  const storage = memoryStorage();
  const store = new BrowserTokenStore(() => storage);
  return { store, ...createSession({ baseUrl: parseApiUrl(STAGING_API_URL), store }) };
};

describe.skipIf(!STAGING_API_URL)('against a real server', () => {
  it('answers the health check', async () => {
    expect((await session().publicApi.getHealth()).status).toBe('ok');
  });

  it.skipIf(!STAGING_WEB_ORIGIN)('lets this website call it', async () => {
    const reply = await fetch(`${parseApiUrl(STAGING_API_URL)}/me`, {
      method: 'OPTIONS',
      headers: {
        origin: STAGING_WEB_ORIGIN!,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(reply.headers.get('access-control-allow-origin')).toBe(STAGING_WEB_ORIGIN);
  });

  it.skipIf(!STAGING_ACCESS_TOKEN || !STAGING_REFRESH_TOKEN)(
    'opens for a restaurant account',
    async () => {
      const { controller } = session();
      await controller.signIn({
        accessToken: STAGING_ACCESS_TOKEN!, // secret-scan: allow (a variable name, not a value)
        refreshToken: STAGING_REFRESH_TOKEN!, // secret-scan: allow (a variable name, not a value)
      });
      expect(controller.getState().status).toBe('ready');
    },
  );
});

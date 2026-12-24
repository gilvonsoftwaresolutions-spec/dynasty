// Talks to a real server. Skipped unless one is named:
//
//   STAGING_API_URL=https://api.YOUR-DOMAIN/api/v1 STAGING_WEB_ORIGIN=https://admin.YOUR-DOMAIN \
//     pnpm --filter admin_dashboard test
//
// To check the whole sign-in, add STAGING_STAFF_EMAIL, STAGING_STAFF_PASSWORD and
// STAGING_STAFF_TOTP_SECRET: a staff account that has already set up its authenticator app, and the
// key that was typed into the app. Use a test account. Wait 30 seconds between two runs, because a
// code works once.
//
// To check the menu of an account without its password, add STAGING_ACCESS_TOKEN and STAGING_REFRESH_TOKEN of a staff account
// that has passed the second security code. Renewing uses up the refresh token, so make new ones
// for the next run. The check compares the menu with what the server really allows; run it once
// for each of admin, ops, finance and support.
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canOpen, SECTIONS } from '@/modules/navigation/sections';
import { ServerError } from '@/shared/api/errors';
import { tokensFrom } from '@/shared/session/auth-shapes';
import { parseApiUrl } from '@/shared/config/api-url';
import { createSession } from '@/shared/session/create-session';
import { BrowserTokenStore } from '@/shared/session/token-store';
import { memoryStorage } from './support/fakes';

const { STAGING_API_URL, STAGING_WEB_ORIGIN, STAGING_ACCESS_TOKEN, STAGING_REFRESH_TOKEN } =
  process.env;
const { STAGING_STAFF_EMAIL, STAGING_STAFF_PASSWORD, STAGING_STAFF_TOTP_SECRET } = process.env;

/** The 6-digit code an authenticator app shows for a key (RFC 6238). */
function appCode(key: string): string {
  const bits = [...key.replaceAll(' ', '').toUpperCase()]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', bytes).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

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

  it.skipIf(!STAGING_STAFF_EMAIL || !STAGING_STAFF_PASSWORD || !STAGING_STAFF_TOTP_SECRET)(
    'signs a staff account in only after the second code, and out again',
    async () => {
      const { controller, api, publicApi } = session();
      const tokens = tokensFrom(
        await publicApi.postAuthLogin({
          body: { email: STAGING_STAFF_EMAIL, password: STAGING_STAFF_PASSWORD }, // secret-scan: allow (a variable name, not a value)
        }),
      );
      if (!tokens) throw new Error('Login gave no tokens');
      await controller.signIn(tokens);
      expect(controller.getState()).toMatchObject({ status: 'second-factor', step: 'verify' });
      await expect(api.getAdminStaff()).rejects.toMatchObject({ status: 403 });

      await api.postAuthMfaVerify({ body: { code: appCode(STAGING_STAFF_TOTP_SECRET!) } });
      await controller.start();
      expect(controller.getState().status).toBe('ready');

      await controller.signOut();
      await controller.signIn(tokens);
      expect(controller.getState().status).toBe('signed-out');
    },
    60_000,
  );

  it.skipIf(!STAGING_ACCESS_TOKEN || !STAGING_REFRESH_TOKEN)(
    'shows a staff account the menu that matches what the server allows',
    async () => {
      const { controller, api } = session();
      await controller.signIn({
        accessToken: STAGING_ACCESS_TOKEN!, // secret-scan: allow (a variable name, not a value)
        refreshToken: STAGING_REFRESH_TOKEN!, // secret-scan: allow (a variable name, not a value)
      });
      const state = controller.getState();
      if (state.status !== 'ready') throw new Error(`Not let in: ${state.status}`);

      const wrong: string[] = [];
      for (const section of SECTIONS) {
        for (const operation of section.reads) {
          // Every read is a list without an id (navigation.test.ts checks this).
          const read = api[operation] as () => Promise<unknown>;
          const status = await read().then(
            () => 200,
            (error: unknown) => {
              if (error instanceof ServerError) return error.status;
              throw error;
            },
          );
          const allowed = canOpen({ ...section, reads: [operation] }, state.roles);
          // 404 means that the server has not built the address yet, which proves nothing.
          if (status !== 404 && allowed === (status === 403)) {
            wrong.push(`${operation}: ${status}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    },
    60_000,
  );
});

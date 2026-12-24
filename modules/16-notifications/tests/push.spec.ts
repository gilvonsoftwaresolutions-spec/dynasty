import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import {
  createServer as createHttp2Server,
  type Http2Server,
  type ServerHttp2Session,
} from 'node:http2';
import type { AddressInfo } from 'node:net';
import { DomainError, InMemoryPushSender, type PushMessage } from '@dm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createPushSender,
  isInvalidPushToken,
  PUSH_FAILURE,
  type ClosablePushSender,
  type PushSettings,
} from '../index.js';

// Real HTTP and HTTP/2 against stand-ins for Google and Apple on this computer. Keys are made here.
const pem = { type: 'pkcs8', format: 'pem' } as const;
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const rsaKey = rsa.privateKey.export(pem) as string;
const ecKey = ec.privateKey.export(pem) as string;

const ios = 'a1'.repeat(32);
const iosRider = 'b2'.repeat(32);
const android = 'dGVzdA:APA91b-good';
const hi = (...tokens: string[]): PushMessage => ({ tokens, title: 'Hi', body: 'There' });

type Reply = { status: number; body?: object } | 'silent';
const signIns: URLSearchParams[] = [];
const fcmCalls: { auth: string; path: string; message: Record<string, unknown> }[] = [];
const apnsCalls: { path: string; topic: string; jwt: string; payload: unknown }[] = [];
let fcmReply: (token: string, auth: string) => Reply;
let apnsReply: (device: string, topic: string, jwt: string) => Reply;
let signInReply: Reply;

const read = async (stream: AsyncIterable<unknown>) => {
  let text = '';
  for await (const chunk of stream) text += String(chunk);
  return text;
};

let google: Server;
let apple: Http2Server;
const sessions = new Set<ServerHttp2Session>();
let googleUrl: string;
let appleUrl: string;
const listen = (server: Server | Http2Server) =>
  new Promise<string>((done) =>
    server.listen(0, '127.0.0.1', () =>
      done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

beforeAll(async () => {
  google = createServer(async (req: IncomingMessage, res) => {
    const text = await read(req);
    let reply: Reply;
    if (req.url === '/token') {
      signIns.push(new URLSearchParams(text));
      reply =
        signInReply === 'silent' || signInReply.status !== 200
          ? signInReply
          : { status: 200, body: { access_token: `access-${signIns.length}`, expires_in: 3600 } };
    } else {
      const { message } = JSON.parse(text);
      const auth = req.headers.authorization!;
      fcmCalls.push({ auth, path: req.url!, message });
      reply = fcmReply(message.token, auth);
    }
    if (reply === 'silent') return;
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body ?? {}));
  });
  apple = createHttp2Server();
  apple.on('session', (session) => sessions.add(session));
  apple.on('stream', async (stream, headers) => {
    stream.on('error', () => undefined);
    const payload = JSON.parse(await read(stream));
    const path = headers[':path']!;
    const topic = headers['apns-topic'] as string;
    const jwt = (headers['authorization'] as string).replace('bearer ', '');
    apnsCalls.push({ path, topic, jwt, payload });
    const reply = apnsReply(path.split('/').pop()!, topic, jwt);
    if (reply === 'silent') return;
    stream.respond({ ':status': reply.status });
    stream.end(reply.body ? JSON.stringify(reply.body) : undefined);
  });
  googleUrl = await listen(google);
  appleUrl = await listen(apple);
});

const open: ClosablePushSender[] = [];
afterAll(async () => {
  for (const sender of open) sender.close();
  for (const session of sessions) session.destroy();
  google.closeAllConnections();
  google.close();
  apple.close();
});

beforeEach(() => {
  signIns.length = fcmCalls.length = apnsCalls.length = 0;
  signInReply = { status: 200 };
  fcmReply = () => ({ status: 200 });
  apnsReply = () => ({ status: 200 });
});

let clock = Date.parse('2026-12-22T00:00:00Z');
function sender(change: Partial<PushSettings> = {}): ClosablePushSender {
  const created = createPushSender({
    fcm: {
      projectId: 'dm-test',
      clientEmail: 'push@dm-test.example',
      privateKey: rsaKey,
      signInUrl: `${googleUrl}/token`,
      apiUrl: googleUrl,
    },
    apns: {
      teamId: 'TEAM123456',
      keyId: 'KEY1234567',
      privateKey: ecKey,
      topics: ['ke.example.customer', 'ke.example.provider'],
      environment: 'sandbox',
      origin: appleUrl,
    },
    timeoutMs: 1000,
    now: () => clock,
    ...change,
  });
  open.push(created);
  return created;
}

const claimsOf = (jwt: string) =>
  JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
const signedBy = (jwt: string, key: typeof rsa.publicKey) => {
  const [header, claims, signature] = jwt.split('.');
  return verify(
    'sha256',
    Buffer.from(`${header}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' },
    Buffer.from(signature!, 'base64url'),
  );
};

const fcmError = (status: number, errorCode: string, message = 'x'): Reply => ({
  status,
  body: {
    error: { message, details: [{ '@type': 'type.googleapis.com/FcmError', errorCode }] },
  },
});

describe('sending', () => {
  it('sends Android tokens through FCM with a signed sign-in', async () => {
    const result = await sender().send({ ...hi(android), data: { orderNumber: 'A1' } });
    expect(result).toEqual({ delivered: [android], failed: [] });
    expect(fcmCalls).toEqual([
      {
        auth: 'Bearer access-1',
        path: '/v1/projects/dm-test/messages:send',
        message: {
          token: android,
          notification: { title: 'Hi', body: 'There' },
          data: { orderNumber: 'A1' },
        },
      },
    ]);
    const assertion = signIns[0]!.get('assertion')!;
    expect(signedBy(assertion, rsa.publicKey)).toBe(true);
    expect(claimsOf(assertion)).toMatchObject({ iss: 'push@dm-test.example' });
  });

  it('sends iPhone tokens through APNs with a signed provider token', async () => {
    const result = await sender().send({ ...hi(ios), data: { orderNumber: 'A1' } });
    expect(result).toEqual({ delivered: [ios], failed: [] });
    expect(apnsCalls[0]).toMatchObject({
      path: `/3/device/${ios}`,
      topic: 'ke.example.customer',
      payload: { orderNumber: 'A1', aps: { alert: { title: 'Hi', body: 'There' } } },
    });
    expect(signedBy(apnsCalls[0]!.jwt, ec.publicKey)).toBe(true);
    expect(claimsOf(apnsCalls[0]!.jwt).iss).toBe('TEAM123456');
  });

  it('tries the other app when a token belongs to it', async () => {
    apnsReply = (_device, topic) =>
      topic === 'ke.example.provider'
        ? { status: 200 }
        : { status: 400, body: { reason: 'DeviceTokenNotForTopic' } };
    expect((await sender().send(hi(iosRider))).delivered).toEqual([iosRider]);
    expect(apnsCalls.map((c) => c.topic)).toEqual(['ke.example.customer', 'ke.example.provider']);
  });

  it('sends once to a repeated token and signs in once for many', async () => {
    const tokens = Array.from({ length: 60 }, (_, i) => `device:${i}`);
    const push = sender();
    const result = await push.send(hi(...tokens, ...tokens));
    await push.send(hi(android));
    expect(result.delivered).toEqual(tokens);
    expect(fcmCalls).toHaveLength(61);
    expect(signIns).toHaveLength(1);
  });

  it('renews the sign-ins when they grow old', async () => {
    const push = sender();
    await push.send(hi(android, ios));
    clock += 61 * 60_000;
    await push.send(hi(android, ios));
    expect(signIns).toHaveLength(2);
    expect(apnsCalls[1]!.jwt).not.toBe(apnsCalls[0]!.jwt);
  });

  it('signs in again once when Google refuses the sign-in', async () => {
    fcmReply = (_token, auth) => (auth === 'Bearer access-1' ? { status: 401 } : { status: 200 });
    expect((await sender().send(hi(android))).delivered).toEqual([android]);
    expect(signIns).toHaveLength(2);
  });
});

describe('failures', () => {
  it('reports invalid tokens from both providers, and keeps good ones', async () => {
    fcmReply = (token) => {
      if (token === 'gone:1') return fcmError(404, 'UNREGISTERED');
      if (token === 'junk:1') {
        return fcmError(
          400,
          'INVALID_ARGUMENT',
          'The registration token is not a valid FCM registration token',
        );
      }
      return { status: 200 };
    };
    const dead = 'c3'.repeat(32);
    const bad = 'd4'.repeat(32);
    apnsReply = (device) => {
      if (device === dead) return { status: 410, body: { reason: 'Unregistered' } };
      if (device === bad) return { status: 400, body: { reason: 'BadDeviceToken' } };
      return { status: 200 };
    };
    const result = await sender().send(
      hi(android, 'gone:1', 'junk:1', dead, bad, ios, '', 'has space'),
    );
    expect(result.delivered).toEqual([android, ios]);
    expect(result.failed.map((f) => f.token)).toEqual([
      'gone:1',
      'junk:1',
      dead,
      bad,
      '',
      'has space',
    ]);
    expect(result.failed.every((f) => isInvalidPushToken(f.reason))).toBe(true);
  });

  it.each<[Reply, string]>([
    [fcmError(400, 'INVALID_ARGUMENT', 'Invalid value at message.data'), PUSH_FAILURE.REJECTED],
    [fcmError(403, 'SENDER_ID_MISMATCH'), PUSH_FAILURE.REJECTED],
    [fcmError(401, 'THIRD_PARTY_AUTH_ERROR'), PUSH_FAILURE.AUTHENTICATION],
    [fcmError(429, 'QUOTA_EXCEEDED'), PUSH_FAILURE.RATE_LIMITED],
    [fcmError(503, 'UNAVAILABLE'), PUSH_FAILURE.UNAVAILABLE],
    ['silent', PUSH_FAILURE.TIMED_OUT],
  ])('does not call a token invalid for another FCM problem %#', async (reply, reason) => {
    fcmReply = () => reply;
    const result = await sender().send(hi(android));
    expect(result.failed).toEqual([{ token: android, reason }]);
  });

  it.each<[Reply, string]>([
    [{ status: 400, body: { reason: 'DeviceTokenNotForTopic' } }, PUSH_FAILURE.REJECTED],
    [{ status: 403, body: { reason: 'InvalidProviderToken' } }, PUSH_FAILURE.AUTHENTICATION],
    [{ status: 429, body: { reason: 'TooManyRequests' } }, PUSH_FAILURE.RATE_LIMITED],
    [{ status: 503, body: { reason: 'ServiceUnavailable' } }, PUSH_FAILURE.UNAVAILABLE],
    ['silent', PUSH_FAILURE.TIMED_OUT],
  ])('does not call a token invalid for another APNs problem %#', async (reply, reason) => {
    apnsReply = () => reply;
    const result = await sender().send(hi(ios));
    expect(result.failed).toEqual([{ token: ios, reason }]);
  });

  it('renews an expired Apple token only when Apple allows a new one', async () => {
    const push = sender();
    await push.send(hi(ios));
    const first = apnsCalls[0]!.jwt;
    apnsReply = (_d, _t, jwt) =>
      jwt === first ? { status: 403, body: { reason: 'ExpiredProviderToken' } } : { status: 200 };
    expect((await push.send(hi(ios))).failed[0]?.reason).toBe(PUSH_FAILURE.AUTHENTICATION);
    clock += 25 * 60_000;
    expect((await push.send(hi(ios))).delivered).toEqual([ios]);
  });

  it('reports a refused sign-in and works again afterwards', async () => {
    const push = sender();
    signInReply = { status: 400 };
    expect((await push.send(hi(android))).failed[0]?.reason).toBe(PUSH_FAILURE.AUTHENTICATION);
    signInReply = { status: 200 };
    expect((await push.send(hi(android))).delivered).toEqual([android]);
  });

  it('reports a provider that cannot be reached', async () => {
    const push = sender({
      fcm: {
        projectId: 'p',
        clientEmail: 'e',
        privateKey: rsaKey,
        signInUrl: 'http://127.0.0.1:1/token',
      },
      apns: {
        teamId: 't',
        keyId: 'k',
        privateKey: ecKey,
        topics: ['a'],
        environment: 'sandbox',
        origin: 'http://127.0.0.1:1',
      },
    });
    const result = await push.send(hi(android, ios));
    expect(result.failed.map((f) => f.reason)).toEqual([
      PUSH_FAILURE.UNAVAILABLE,
      PUSH_FAILURE.UNAVAILABLE,
    ]);
  });

  it('says so when a provider has no credentials', async () => {
    const result = await sender({ apns: undefined }).send(hi(ios));
    expect(result.failed).toEqual([{ token: ios, reason: PUSH_FAILURE.NOT_CONFIGURED }]);
  });
});

describe('bad input', () => {
  it('refuses a bad message before anything is sent', async () => {
    const changes: object[] = [
      { tokens: 'abc' },
      { tokens: [1] },
      { title: ' ' },
      { body: undefined },
      { body: 'x'.repeat(5000) },
      { data: ['a'] },
      { data: { a: 1 } },
      { data: { aps: 'x' } },
      { data: { 'google.x': 'x' } },
    ];
    for (const change of changes) {
      await expect(
        sender().send({ ...hi(android, ios), ...change } as PushMessage),
        JSON.stringify(change).slice(0, 40),
      ).rejects.toThrow(DomainError);
    }
    expect(signIns.length + fcmCalls.length + apnsCalls.length).toBe(0);
  });

  it('refuses bad credentials at start, without showing the key', () => {
    const apns = {
      teamId: 't',
      keyId: 'k',
      privateKey: ecKey,
      topics: ['a'],
      environment: 'sandbox' as const,
    };
    expect(() => sender({ apns: { ...apns, privateKey: rsaKey } })).toThrow(/P-256/);
    expect(() => sender({ apns: { ...apns, topics: [] } })).toThrow(/bundle id/);
    expect(() =>
      sender({ fcm: { projectId: 'p', clientEmail: 'e', privateKey: 'not-a-key' } }),
    ).toThrow(/^The FCM private key is not a usable RSA private key$/);
  });
});

// The same promises as the shared PushSender contract test, for the real adapter and the fake.
describe.each([
  ['real adapter', () => sender()],
  ['fake adapter', () => new InMemoryPushSender(new Set(['bad:token']))],
])('PushSender contract: %s', (_name, create) => {
  it('puts every token in exactly one of delivered or failed', async () => {
    fcmReply = (token) => (token === 'bad:token' ? fcmError(404, 'UNREGISTERED') : { status: 200 });
    const result = await create().send(hi('good:1', 'bad:token', 'good:2'));
    expect(result.delivered).toEqual(['good:1', 'good:2']);
    expect(result.failed).toEqual([{ token: 'bad:token', reason: 'invalid token' }]);
  });

  it('accepts an empty token list and reports nothing', async () => {
    expect(await create().send(hi())).toEqual({ delivered: [], failed: [] });
  });
});

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DomainError, type SmsMessage } from '@dm/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSmsSender,
  FakeSmsSender,
  SMS_FAILURE,
  SmsSendError,
  type SmsSettings,
} from '../index.js';

// Real HTTP against a stand-in for Africa's Talking on this computer. All values are made up.
const hi: SmsMessage = { to: '+254700000001', text: 'Hi & welcome + more' };

type Reply = { status: number; body?: string; location?: string } | 'silent' | 'half' | 'drop';
const calls: { method: string; path: string; key: string; form: Record<string, string> }[] = [];
let reply: Reply;
let sent = 0;

const answer = (recipients: unknown, status = 201): Reply => ({
  status,
  body: JSON.stringify({ SMSMessageData: { Message: 'x', Recipients: recipients } }),
});
const accepted = (statusCode = 101): Reply =>
  answer([{ number: hi.to, statusCode, status: 'Success', messageId: `ATXid_${++sent}` }]);

let provider: Server;
let apiUrl: string;

beforeAll(async () => {
  provider = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    calls.push({
      method: req.method!,
      path: req.url!,
      key: req.headers['apikey'] as string,
      form: Object.fromEntries(new URLSearchParams(text)),
    });
    if (reply === 'silent') return;
    if (reply === 'drop') return void req.socket.destroy();
    if (reply === 'half') {
      res.writeHead(201);
      return void res.write('{"SMSMessageData":');
    }
    res.writeHead(reply.status, reply.location ? { location: reply.location } : {});
    res.end(reply.body ?? '');
  });
  await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
  apiUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});

afterAll(() => {
  provider.closeAllConnections();
  provider.close();
});

beforeEach(() => {
  calls.length = 0;
  reply = accepted();
});

const sender = (change: Partial<SmsSettings> = {}) =>
  createSmsSender({ username: 'dm-test', apiKey: 'made-up-key', apiUrl, ...change });

async function failureOf(promise: Promise<unknown>): Promise<SmsSendError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SmsSendError);
  return error as SmsSendError;
}

describe('sending', () => {
  it('posts one message and returns the provider message id', async () => {
    const result = await sender({ senderId: 'DYNASTY' }).send(hi);
    expect(result).toEqual({ messageId: `ATXid_${sent}` });
    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/version1/messaging',
        key: 'made-up-key',
        form: {
          username: 'dm-test',
          to: hi.to,
          message: hi.text,
          bulkSMSMode: '1',
          from: 'DYNASTY',
        },
      },
    ]);
  });

  it('sends no sender id when none is set', async () => {
    await sender().send(hi);
    expect(calls[0]!.form).not.toHaveProperty('from');
  });

  it.each([100, 102])('counts status %i as accepted', async (code) => {
    reply = accepted(code);
    await expect(sender().send(hi)).resolves.toHaveProperty('messageId');
  });

  it.each([
    ['dm-live', 'https://api.africastalking.com/version1/messaging'],
    ['sandbox', 'https://api.sandbox.africastalking.com/version1/messaging'],
  ])('uses the right address for username %s', async (username, address) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'));
    try {
      await failureOf(createSmsSender({ username, apiKey: 'made-up-key' }).send(hi));
      expect(spy.mock.calls[0]![0]).toBe(address);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('timeout and provider errors', () => {
  it.each<Reply>(['silent', 'half'])('reports a timeout (%s)', async (kind) => {
    reply = kind;
    const error = await failureOf(sender({ timeoutMs: 200 }).send(hi));
    expect(error.reason).toBe(SMS_FAILURE.TIMED_OUT);
    expect(calls).toHaveLength(1);
  });

  it('reports a dropped connection, without sending again', async () => {
    reply = 'drop';
    expect((await failureOf(sender().send(hi))).reason).toBe(SMS_FAILURE.UNAVAILABLE);
    expect(calls).toHaveLength(1);
  });

  it('reports a provider that cannot be reached', async () => {
    const error = await failureOf(sender({ apiUrl: 'http://127.0.0.1:1' }).send(hi));
    expect(error.reason).toBe(SMS_FAILURE.UNAVAILABLE);
  });

  it.each([
    [200, SMS_FAILURE.BAD_ANSWER],
    [400, SMS_FAILURE.REJECTED],
    [401, SMS_FAILURE.AUTHENTICATION],
    [429, SMS_FAILURE.RATE_LIMITED],
    [500, SMS_FAILURE.UNAVAILABLE],
    [503, SMS_FAILURE.UNAVAILABLE],
  ])('reports HTTP %i as "%s"', async (status, reason) => {
    reply = { status, body: 'The supplied authentication is invalid' };
    const error = await failureOf(sender().send(hi));
    expect(error).toMatchObject({ reason, providerStatus: status });
    expect(calls).toHaveLength(1);
  });

  it.each([
    [401, SMS_FAILURE.REJECTED],
    [402, SMS_FAILURE.REJECTED],
    [403, SMS_FAILURE.INVALID_NUMBER],
    [404, SMS_FAILURE.INVALID_NUMBER],
    [405, SMS_FAILURE.NO_BALANCE],
    [406, SMS_FAILURE.INVALID_NUMBER],
    [407, SMS_FAILURE.REJECTED],
    [500, SMS_FAILURE.UNAVAILABLE],
    [501, SMS_FAILURE.UNAVAILABLE],
    [502, SMS_FAILURE.REJECTED],
    [999, SMS_FAILURE.REJECTED],
  ])('reports recipient status %i as "%s", though HTTP succeeded', async (code, reason) => {
    reply = answer([{ statusCode: code, messageId: 'None' }]);
    expect(await failureOf(sender().send(hi))).toMatchObject({ reason, providerStatus: code });
  });

  it('reports a request refused as a whole', async () => {
    reply = answer([]);
    expect((await failureOf(sender().send(hi))).reason).toBe(SMS_FAILURE.REJECTED);
  });

  it.each<Reply>([
    { status: 201, body: 'null' },
    { status: 201, body: '{}' },
    answer('x'),
    answer([{}]),
    answer([{ statusCode: 101 }]),
    answer([{ statusCode: 101, messageId: 'None' }]),
  ])('never reports success for an answer it cannot read %#', async (bad) => {
    reply = bad;
    expect((await failureOf(sender().send(hi))).reason).toBe(SMS_FAILURE.BAD_ANSWER);
  });

  it('does not follow a redirect with the API key', async () => {
    reply = { status: 307, location: `${apiUrl}/elsewhere` };
    await failureOf(sender().send(hi));
    expect(calls.map((c) => c.path)).toEqual(['/version1/messaging']);
  });

  it('keeps the number, text and key out of the error', async () => {
    reply = { status: 400, body: `${hi.to} ${hi.text} made-up-key` };
    const error = await failureOf(sender().send(hi));
    const shown = `${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`;
    for (const secret of [hi.to, hi.text, 'made-up-key']) expect(shown).not.toContain(secret);
  });
});

describe('bad input', () => {
  const bad: [string, unknown][] = [
    ['no message', undefined],
    ['local number', { ...hi, to: '0700000001' }],
    ['two numbers', { ...hi, to: '+254700000001,+254700000002' }],
    ['number with a new line', { ...hi, to: '+254700000001\n' }],
    ['number that is not text', { ...hi, to: 254700000001 }],
    ['blank text', { ...hi, text: '  ' }],
    ['no text', { to: hi.to }],
  ];

  it.each(bad)('refuses %s before anything is sent', async (_name, message) => {
    for (const adapter of [sender(), new FakeSmsSender()]) {
      await expect(adapter.send(message as SmsMessage)).rejects.toMatchObject({
        constructor: DomainError,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(calls).toHaveLength(0);
  });

  it.each<[Partial<SmsSettings>, RegExp]>([
    [{ username: '' }, /username/],
    [{ apiKey: ' ' }, /API key/],
    [{ apiKey: undefined }, /API key/],
    [{ senderId: '' }, /sender id/],
    [{ timeoutMs: 0 }, /timeout/],
    [{ timeoutMs: Number.NaN }, /timeout/],
  ])('refuses bad settings at start %#', (change, message) => {
    expect(() => sender(change)).toThrow(message);
  });
});

describe('fake adapter', () => {
  it('keeps what was sent', async () => {
    const fake = new FakeSmsSender();
    await fake.send(hi);
    expect(fake.sent).toEqual([hi]);
  });

  it('acts out a timeout for a chosen number, and records nothing for it', async () => {
    const fake = new FakeSmsSender(new Map([[hi.to, SMS_FAILURE.TIMED_OUT]]));
    expect((await failureOf(fake.send(hi))).reason).toBe(SMS_FAILURE.TIMED_OUT);
    expect(fake.sent).toEqual([]);
    await expect(fake.send({ ...hi, to: '+254700000002' })).resolves.toHaveProperty('messageId');
  });
});

// The same promises as the shared SmsSender contract test, for the real adapter and the fake.
describe.each([
  ['real adapter', () => sender()],
  ['fake adapter', () => new FakeSmsSender()],
])('SmsSender contract: %s', (_name, create) => {
  it('returns a message id, different for each message', async () => {
    const port = create();
    const first = await port.send(hi);
    reply = accepted();
    const second = await port.send(hi);
    expect(first.messageId).toBeTruthy();
    expect(second.messageId).not.toBe(first.messageId);
  });

  it('refuses a number that is not in international format', async () => {
    await expect(create().send({ to: '0700000001', text: 'x' })).rejects.toThrow();
  });
});

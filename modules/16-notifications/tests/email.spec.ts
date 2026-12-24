import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { DomainError, type EmailMessage } from '@dm/contracts';
import { SMTPServer, type SMTPServerOptions } from 'smtp-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createEmailSender,
  EMAIL_FAILURE,
  EmailSendError,
  FakeEmailSender,
  type EmailSettings,
} from '../index.js';

// Real SMTP against a stand-in mail server on this computer. All values are made up.
const hi: EmailMessage = { to: 'asha@example.co.ke', subject: 'Welcome', text: 'Hello Asha' };
const login = { user: 'dm-test', password: 'made-up-password' }; // secret-scan: allow

type Step = 'auth' | 'from' | 'to' | 'data';
const refusals: Partial<Record<Step, number>> = {};
let silent: Step | undefined;
const logins: { user?: string; secure: boolean }[] = [];
const received: { from: string; to: string[]; raw: string }[] = [];

/** Answers a step as the test asks: accept, refuse with a code, or say nothing. */
function step(name: Step, callback: (error?: Error) => void, accept = () => callback()): void {
  if (silent === name) return;
  const code = refusals[name];
  if (!code) return accept();
  callback(Object.assign(new Error('refused asha@example.co.ke'), { responseCode: code }));
}

const open: SMTPServer[] = [];
async function mailServer(options: SMTPServerOptions = {}): Promise<number> {
  const server = new SMTPServer({
    logger: false,
    onAuth(auth, session, callback) {
      logins.push({ user: auth.username, secure: session.secure });
      step('auth', callback, () => callback(null, { user: auth.username }));
    },
    onMailFrom: (_address, _session, callback) => step('from', callback),
    onRcptTo: (_address, _session, callback) => step('to', callback),
    onData(stream, session, callback) {
      let raw = '';
      stream.on('data', (chunk) => (raw += String(chunk)));
      stream.on('end', () =>
        step('data', callback, () => {
          const { mailFrom, rcptTo } = session.envelope;
          received.push({
            from: mailFrom ? mailFrom.address : '',
            to: rcptTo.map((r) => r.address),
            raw,
          });
          callback();
        }),
      );
    },
    ...options,
  });
  server.on('error', () => undefined);
  open.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.server.address() as AddressInfo).port;
}

const sockets = new Set<Socket>();
const rawServers: Server[] = [];
async function rawServer(onSocket: (socket: Socket) => void): Promise<number> {
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    onSocket(socket);
  });
  rawServers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
}

let port: number;
beforeAll(async () => {
  port = await mailServer();
});
afterAll(async () => {
  for (const socket of sockets) socket.destroy();
  for (const server of rawServers) server.close();
  await Promise.all(open.map((s) => new Promise<void>((done) => s.close(() => done()))));
}, 40_000);

beforeEach(() => {
  logins.length = received.length = 0;
  silent = undefined;
  for (const key of Object.keys(refusals)) delete refusals[key as Step];
});

/** The stand-in server has a self-signed certificate, so tests accept it on purpose. */
const sender = (change: Partial<EmailSettings> = {}) =>
  createEmailSender({
    host: '127.0.0.1',
    port,
    ...login,
    from: 'no-reply@example.co.ke',
    tls: { rejectUnauthorized: false },
    timeoutMs: 2000,
    ...change,
  });

async function failureOf(promise: Promise<unknown>): Promise<EmailSendError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(EmailSendError);
  return error as EmailSendError;
}

describe('sending', () => {
  it('signs in over TLS and sends one email', async () => {
    const { messageId } = await sender().send({ ...hi, html: '<p>Hello <b>Asha</b></p>' });
    expect(logins).toEqual([{ user: 'dm-test', secure: true }]);
    expect(received).toHaveLength(1);
    const [email] = received;
    expect(email).toMatchObject({ from: 'no-reply@example.co.ke', to: [hi.to] });
    expect(email!.raw).toContain(`Message-ID: ${messageId}`);
    expect(email!.raw).toContain('Subject: Welcome');
    expect(email!.raw).toContain('Hello Asha');
    expect(email!.raw).toContain('<p>Hello <b>Asha</b></p>');
  });

  it('can use TLS from the start of the connection', async () => {
    const tlsPort = await mailServer({ secure: true });
    await sender({ port: tlsPort, secure: true }).send(hi);
    expect(received).toHaveLength(1);
  });
});

describe('the connection must be safe', () => {
  it('never sends the password to a server without encryption', async () => {
    const plain = await mailServer({ disabledCommands: ['STARTTLS'], allowInsecureAuth: true });
    const error = await failureOf(sender({ port: plain }).send(hi));
    expect(error.reason).toBe(EMAIL_FAILURE.INSECURE);
    expect(logins).toHaveLength(0);
    expect(received).toHaveLength(0);
  });

  it('refuses a certificate it cannot trust', async () => {
    const error = await failureOf(sender({ tls: undefined }).send(hi));
    expect(error.reason).toBe(EMAIL_FAILURE.INSECURE);
    expect(logins).toHaveLength(0);
  });
});

describe('timeout and provider errors', () => {
  it.each<Step>(['auth', 'from', 'to', 'data'])('reports silence at %s', async (at) => {
    silent = at;
    const error = await failureOf(sender({ timeoutMs: 500 }).send(hi));
    expect(error.reason).toBe(EMAIL_FAILURE.TIMED_OUT);
  });

  it('limits the whole send, even when the server never stops talking', async () => {
    const timers: NodeJS.Timeout[] = [];
    const dripping = await rawServer((socket) => {
      socket.write('220-slow\r\n');
      timers.push(setInterval(() => socket.write('220-still slow\r\n'), 100));
    });
    try {
      const error = await failureOf(sender({ port: dripping, timeoutMs: 500 }).send(hi));
      expect(error.reason).toBe(EMAIL_FAILURE.TIMED_OUT);
    } finally {
      timers.forEach(clearInterval);
    }
  });

  it.each<[Step, number, string]>([
    ['auth', 535, EMAIL_FAILURE.AUTHENTICATION],
    ['auth', 454, EMAIL_FAILURE.UNAVAILABLE],
    ['from', 553, EMAIL_FAILURE.REJECTED],
    ['from', 530, EMAIL_FAILURE.AUTHENTICATION],
    ['to', 550, EMAIL_FAILURE.ADDRESS_REFUSED],
    ['to', 450, EMAIL_FAILURE.UNAVAILABLE],
    ['data', 554, EMAIL_FAILURE.REJECTED],
    ['data', 451, EMAIL_FAILURE.UNAVAILABLE],
  ])('reports a refusal at %s with code %i', async (at, code, reason) => {
    refusals[at] = code;
    const error = await failureOf(sender().send(hi));
    expect(error).toMatchObject({ reason, providerStatus: code });
    expect(received).toHaveLength(0);
    expect(logins).toHaveLength(1);
  });

  it('reports a server that cannot be reached', async () => {
    const error = await failureOf(sender({ port: 1 }).send(hi));
    expect(error.reason).toBe(EMAIL_FAILURE.UNAVAILABLE);
  });

  it('reports a server that hangs up, without trying again', async () => {
    let connections = 0;
    const closing = await rawServer((socket) => {
      connections++;
      socket.destroy();
    });
    const error = await failureOf(sender({ port: closing }).send(hi));
    expect(error.reason).toBe(EMAIL_FAILURE.UNAVAILABLE);
    expect(connections).toBe(1);
  });

  it('keeps addresses, content and password out of the error', async () => {
    refusals.to = 550;
    const error = await failureOf(sender().send(hi));
    const shown = `${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`;
    for (const secret of [hi.to, hi.subject, hi.text, login.password, 'no-reply']) {
      expect(shown).not.toContain(secret);
    }
  });
});

describe('bad input', () => {
  const bad: [string, unknown][] = [
    ['no message', undefined],
    ['no @', { ...hi, to: 'not-an-email' }],
    ['two addresses', { ...hi, to: 'a@example.co.ke, b@example.co.ke' }],
    ['a name with the address', { ...hi, to: 'A <a@example.co.ke>' }],
    ['a line break in the address', { ...hi, to: 'a@example.co.ke\r\nBcc: b@example.co.ke' }],
    ['a very long address', { ...hi, to: `${'a'.repeat(250)}@example.co.ke` }],
    ['a line break in the subject', { ...hi, subject: 'Hi\r\nBcc: b@example.co.ke' }],
    ['no subject', { ...hi, subject: ' ' }],
    ['no text', { ...hi, text: undefined }],
    ['html that is not text', { ...hi, html: { path: '/etc/passwd' } }],
  ];

  it.each(bad)('refuses %s before anything is sent', async (_name, message) => {
    for (const adapter of [sender(), new FakeEmailSender()]) {
      await expect(adapter.send(message as EmailMessage)).rejects.toMatchObject({
        constructor: DomainError,
        code: 'VALIDATION_FAILED',
      });
    }
    expect(logins).toHaveLength(0);
  });

  it.each<[Partial<EmailSettings>, RegExp]>([
    [{ host: '' }, /host/],
    [{ port: 0 }, /port/],
    [{ port: Number.NaN }, /port/],
    [{ user: '' }, /user/],
    [{ password: undefined }, /password/],
    [{ from: 'nobody' }, /from/],
    [{ timeoutMs: -1 }, /timeout/],
  ])('refuses bad settings at start %#', (change, message) => {
    expect(() => sender(change)).toThrow(message);
  });
});

describe('fake adapter', () => {
  it('acts out a provider error for a chosen address, and records nothing for it', async () => {
    const fake = new FakeEmailSender(new Map([[hi.to, EMAIL_FAILURE.UNAVAILABLE]]));
    expect((await failureOf(fake.send(hi))).reason).toBe(EMAIL_FAILURE.UNAVAILABLE);
    expect(fake.sent).toEqual([]);
    await fake.send({ ...hi, to: 'juma@example.co.ke' });
    expect(fake.sent).toHaveLength(1);
  });
});

// The same promises as the shared EmailSender contract test, for the real adapter and the fake.
describe.each([
  ['real adapter', () => sender()],
  ['fake adapter', () => new FakeEmailSender()],
])('EmailSender contract: %s', (_name, create) => {
  it('returns a message id, different for each email', async () => {
    const port = create();
    const first = await port.send(hi);
    const second = await port.send(hi);
    expect(first.messageId).toBeTruthy();
    expect(second.messageId).not.toBe(first.messageId);
  });

  it('refuses an address that is not an email address', async () => {
    await expect(create().send({ to: 'not-an-email', subject: 'x', text: 'y' })).rejects.toThrow();
  });
});

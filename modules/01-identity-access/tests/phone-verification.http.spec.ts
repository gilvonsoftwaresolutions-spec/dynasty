import 'reflect-metadata';
import { InMemorySmsSender, type SmsMessage } from '@dm/contracts';
import { applyApiConventions, applyRequestProtection, ProtectionModule } from '@dm/platform';
import { Logger, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdentityModule, type AccountStore, type VerificationStore } from '../index.js';

// Expiry, attempts and the resend wait are tested against PostgreSQL in
// apps/api/test/phone-verification.int-spec.ts.
let codeHash = '';
let hits = 0;
let failing = false;
const fakeStore: VerificationStore = {
  issue: async (_to, hash) => {
    codeHash = hash;
    return true;
  },
  takeAttempt: async () => (codeHash ? { id: 't1', codeHash } : undefined),
  confirm: async () => true,
};
const sender = new (class extends InMemorySmsSender {
  override async send(message: SmsMessage) {
    const result = await super.send(message);
    // The worst case: an error that repeats the whole message.
    if (failing) throw new Error(`could not send ${message.to} ${message.text}`);
    return result;
  }
})();

@Module({
  imports: [
    ProtectionModule.register({
      databaseUrl: '',
      redisUrl: '',
      store: { execute: () => Promise.reject(new Error('not used')) },
      counter: { hit: async () => ({ count: ++hits, resetSeconds: 60 }) },
    }),
    IdentityModule.register({
      database: {} as AccountStore,
      phoneVerification: fakeStore,
      sms: sender,
    }),
  ],
})
class TestModule {}

describe('phone verification addresses', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    applyApiConventions(app);
    applyRequestProtection(app);
    await app.init();
  });
  afterAll(() => app.close());
  beforeEach(() => {
    codeHash = '';
    hits = 0;
    failing = false;
    sender.sent.length = 0;
  });
  const post = (path: string, body: object) =>
    request(app.getHttpServer()).post(`/api/v1/auth/phone/${path}`).send(body);
  const sentCode = () => /\b\d{8}\b/.exec(sender.sent.at(-1)!.text)![0];

  it('sends a code to the number however it is typed, and stores only its hash', async () => {
    await post('otp', { phone: '0712 345 678' }).expect(200);
    expect(sender.sent[0]!.to).toBe('+254712345678');
    // One SMS, not two.
    expect(sender.sent[0]!.text.length).toBeLessThanOrEqual(160);
    expect(codeHash).toMatch(/^scrypt\$/);
    expect(codeHash).not.toContain(sentCode());
    await post('verify', { phone: '+254712345678', code: sentCode() }).expect(200);
  });

  it('never logs the code or the number, even when sending fails', async () => {
    const logged: unknown[] = [];
    const spies = (['log', 'error', 'warn', 'debug', 'verbose'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation((...args) => void logged.push(args)),
    );
    failing = true;
    await post('otp', { phone: '0712345678' }).expect(200);
    const code = sentCode();
    await post('verify', { phone: '0712345678', code }).expect(200);
    await vi.waitFor(() => expect(JSON.stringify(logged)).toContain('not sent'));
    expect(JSON.stringify(logged)).not.toContain(code);
    expect(JSON.stringify(logged)).not.toContain('712345678');
    spies.forEach((spy) => spy.mockRestore());
  });

  it.each([
    ['otp', {}],
    ['otp', { phone: '12' }],
    ['otp', { phone: 712345678 }],
    ['otp', { phone: '0712345678', userId: 'x' }],
    ['verify', { phone: '0712345678' }],
    ['verify', { phone: '0712345678', code: '1234' }],
    ['verify', { code: '12345678' }],
  ])('refuses bad input to %s: %o', async (path, body) => {
    const reply = await post(path, body).expect(400);
    expect(reply.body.error.code).toBe('VALIDATION_FAILED');
    expect(sender.sent).toHaveLength(0);
  });

  // Longer, because every request does a deliberately slow hash.
  it('limits resending from one network address', { timeout: 30_000 }, async () => {
    for (let i = 0; i < 20; i++) await post('otp', { phone: '0712345678' }).expect(200);
    await post('otp', { phone: '0712345678' }).expect(429);
  });
});

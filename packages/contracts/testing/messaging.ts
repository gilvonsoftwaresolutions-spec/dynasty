import { describe, expect, it } from 'vitest';
import type { EmailSender } from '../ports/email.js';
import type { PushSender } from '../ports/push.js';
import type { SmsSender } from '../ports/sms.js';

/** Run this against any EmailSender: the fake now, a real adapter later. */
export function describeEmailSenderContract(name: string, create: () => EmailSender): void {
  describe(`${name} satisfies the EmailSender contract`, () => {
    it('returns a message id, different for each email', async () => {
      const port = create();
      const message = { to: 'a@example.co.ke', subject: 'Hello', text: 'Hi' };
      const first = await port.send(message);
      const second = await port.send(message);
      expect(first.messageId).toBeTruthy();
      expect(second.messageId).not.toBe(first.messageId);
    });

    it('refuses an address that is not an email address', async () => {
      await expect(
        create().send({ to: 'not-an-email', subject: 'x', text: 'y' }),
      ).rejects.toThrow();
    });
  });
}

export function describeSmsSenderContract(name: string, create: () => SmsSender): void {
  describe(`${name} satisfies the SmsSender contract`, () => {
    it('returns a message id, different for each message', async () => {
      const port = create();
      const first = await port.send({ to: '+254700000001', text: 'Code 123456' });
      const second = await port.send({ to: '+254700000001', text: 'Code 654321' });
      expect(first.messageId).toBeTruthy();
      expect(second.messageId).not.toBe(first.messageId);
    });

    it('refuses a number that is not in international format', async () => {
      await expect(create().send({ to: '0700000001', text: 'x' })).rejects.toThrow();
    });
  });
}

/** `create` gets the tokens that the implementation must treat as no longer valid. */
export function describePushSenderContract(
  name: string,
  create: (invalidTokens: string[]) => PushSender,
): void {
  describe(`${name} satisfies the PushSender contract`, () => {
    it('puts every token in exactly one of delivered or failed', async () => {
      const port = create(['bad-token']);
      const result = await port.send({
        tokens: ['good-1', 'bad-token', 'good-2'],
        title: 'Hi',
        body: 'There',
      });
      expect([...result.delivered, ...result.failed.map((f) => f.token)].sort()).toEqual([
        'bad-token',
        'good-1',
        'good-2',
      ]);
      expect(result.failed.map((f) => f.token)).toEqual(['bad-token']);
      expect(result.failed[0]?.reason).toBeTruthy();
    });

    it('accepts an empty token list and reports nothing', async () => {
      const result = await create([]).send({ tokens: [], title: 'Hi', body: 'There' });
      expect(result).toEqual({ delivered: [], failed: [] });
    });
  });
}

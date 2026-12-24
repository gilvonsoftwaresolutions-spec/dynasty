import { describe, expect, it } from 'vitest';
import type { DarajaGateway } from '../ports/daraja.js';

const PAYMENT = {
  amount: 250,
  phone: '+254700000001',
  accountReference: 'REQ-1',
  description: 'Parcel delivery',
};

export function describeDarajaGatewayContract(name: string, create: () => DarajaGateway): void {
  describe(`${name} satisfies the DarajaGateway contract`, () => {
    it('starts a payment that is pending until it is settled', async () => {
      const port = create();
      const { checkoutRequestId } = await port.stkPush(PAYMENT);
      expect(checkoutRequestId).toBeTruthy();
      expect((await port.stkQuery(checkoutRequestId)).status).toBe('pending');
    });

    it('gives a different id to each payment', async () => {
      const port = create();
      const a = await port.stkPush(PAYMENT);
      const b = await port.stkPush(PAYMENT);
      expect(a.checkoutRequestId).not.toBe(b.checkoutRequestId);
    });

    it('refuses an amount that is not whole shillings of at least 1', async () => {
      const port = create();
      await expect(port.stkPush({ ...PAYMENT, amount: 0 })).rejects.toThrow();
      await expect(port.stkPush({ ...PAYMENT, amount: 10.5 })).rejects.toThrow();
    });

    it('answers NOT_FOUND for a payment it does not know', async () => {
      await expect(create().stkQuery('unknown')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('accepts the C2B URLs and returns a conversation id for B2C, B2B and reversal', async () => {
      const port = create();
      expect(
        await port.registerC2bUrls({
          confirmationUrl: 'https://example.co.ke/c',
          validationUrl: 'https://example.co.ke/v',
        }),
      ).toEqual({ accepted: true });
      expect(
        (await port.b2c({ amount: 100, phone: '+254700000001', remarks: 'Payout' })).conversationId,
      ).toBeTruthy();
      expect(
        (await port.b2b({ amount: 100, receiverShortCode: '600000', accountReference: 'ACC' }))
          .conversationId,
      ).toBeTruthy();
      expect(
        (await port.reversal({ transactionId: 'T1', amount: 100, remarks: 'Refund' }))
          .conversationId,
      ).toBeTruthy();
    });
  });
}

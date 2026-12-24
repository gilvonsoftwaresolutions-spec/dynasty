import { describe, expect, it } from 'vitest';
import {
  FakeDarajaGateway,
  FakeMapsProvider,
  InMemoryEmailSender,
  InMemoryIdempotencyStore,
  InMemoryPromoValidator,
  InMemoryPushSender,
  InMemoryQuoteProvider,
  InMemoryRequestParties,
  InMemoryServiceExtensionRegistry,
  InMemoryServiceGuard,
  InMemorySmsSender,
  NoDiscountPromoValidator,
  RecordingServiceExtension,
  type Quote,
} from './index.js';
import {
  describeDarajaGatewayContract,
  describeEmailSenderContract,
  describeIdempotencyStoreContract,
  describeMapsProviderContract,
  describePromoValidatorContract,
  describePushSenderContract,
  describeQuoteProviderContract,
  describeRequestPartiesContract,
  describeServiceExtensionRegistryContract,
  describeServiceGuardContract,
  describeSmsSenderContract,
} from './testing/index.js';

// Every port has a fake, and every fake passes the port's contract test.
describeEmailSenderContract('InMemoryEmailSender', () => new InMemoryEmailSender());
describeSmsSenderContract('InMemorySmsSender', () => new InMemorySmsSender());
describePushSenderContract(
  'InMemoryPushSender',
  (invalid) => new InMemoryPushSender(new Set(invalid)),
);
describeMapsProviderContract('FakeMapsProvider', (addresses) => new FakeMapsProvider(addresses));
describeDarajaGatewayContract('FakeDarajaGateway', () => new FakeDarajaGateway());

const NOW = new Date('2026-12-21T12:00:00+03:00');
function quoteSetup() {
  const port = new InMemoryQuoteProvider(() => NOW);
  const base = { customerId: 'customer-1', serviceType: 'parcel', amount: 500 } as const;
  const validQuote: Quote = { ...base, id: 'quote-valid', expiresAt: '2026-12-21T13:00:00+03:00' };
  const expiredQuote: Quote = { ...base, id: 'quote-old', expiresAt: '2026-12-21T11:00:00+03:00' };
  port.add(validQuote);
  port.add(expiredQuote);
  return { port, customerId: 'customer-1', validQuote, expiredQuote };
}
describeQuoteProviderContract('InMemoryQuoteProvider', quoteSetup);

describeServiceGuardContract('InMemoryServiceGuard', () => ({
  port: new InMemoryServiceGuard(['parcel', 'food']),
  active: 'parcel',
  inactive: 'ride',
}));

describeRequestPartiesContract('InMemoryRequestParties', () => {
  const port = new InMemoryRequestParties();
  port.add({ requestId: 'request-1', customerId: 'customer-1', providerId: 'rider-1' });
  return {
    port,
    requestId: 'request-1',
    customerId: 'customer-1',
    providerId: 'rider-1',
    strangerId: 'stranger-1',
  };
});

describePromoValidatorContract('NoDiscountPromoValidator', () => new NoDiscountPromoValidator());
describePromoValidatorContract(
  'InMemoryPromoValidator',
  () => new InMemoryPromoValidator({ ANYCODE: 300 }),
);

describeServiceExtensionRegistryContract('InMemoryServiceExtensionRegistry', () => ({
  registry: new InMemoryServiceExtensionRegistry(),
  makeExtension: (serviceType) => new RecordingServiceExtension(serviceType),
  hooksRun: (extension) => (extension as RecordingServiceExtension).calls.map((call) => call.hook),
}));

describeIdempotencyStoreContract('InMemoryIdempotencyStore', () => new InMemoryIdempotencyStore());

// Behaviour that belongs to the fakes themselves.
describe('fake helpers', () => {
  it('FakeDarajaGateway shows how a payment ended once a test settles it', async () => {
    const daraja = new FakeDarajaGateway();
    const { checkoutRequestId } = await daraja.stkPush({
      amount: 100,
      phone: '+254700000001',
      accountReference: 'R',
      description: 'D',
    });
    daraja.settle(checkoutRequestId, 'succeeded', 'QGH123');
    expect(await daraja.stkQuery(checkoutRequestId)).toEqual({
      status: 'succeeded',
      receipt: 'QGH123',
    });
    expect(daraja.calls.map((call) => call.method)).toEqual(['stkPush', 'stkQuery']);
  });

  it('InMemoryQuoteProvider remembers which request used a quote', async () => {
    const { port, validQuote } = quoteSetup();
    await port.markConsumed(validQuote.id, 'request-1');
    await port.markConsumed(validQuote.id, 'request-2');
    expect(port.consumedBy(validQuote.id)).toBe('request-1');
  });

  it('InMemoryServiceGuard can switch a service off and on', async () => {
    const guard = new InMemoryServiceGuard();
    guard.setActive('ride', false);
    await expect(guard.assertActive('ride')).rejects.toMatchObject({ code: 'SERVICE_INACTIVE' });
    guard.setActive('ride', true);
    await expect(guard.assertActive('ride')).resolves.toBeUndefined();
  });

  it('InMemoryPromoValidator caps the discount at the amount', async () => {
    const promo = new InMemoryPromoValidator({ BIG: 5000 });
    expect(await promo.apply('BIG', 'customer-1', 1000)).toEqual({ discountAmount: 1000 });
  });

  it('InMemoryIdempotencyStore forgets a key after its time is up', async () => {
    let now = NOW.getTime();
    const store = new InMemoryIdempotencyStore(() => new Date(now), 60);
    let runs = 0;
    await store.execute('s', 'k', async () => ++runs);
    now += 61_000;
    await store.execute('s', 'k', async () => ++runs);
    expect(runs).toBe(2);
  });

  it('InMemoryIdempotencyStore does not remember a failed attempt', async () => {
    const store = new InMemoryIdempotencyStore();
    await expect(
      store.execute('s', 'k', async () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    const retry = await store.execute('s', 'k', async () => 'ok');
    expect(retry).toEqual({ result: 'ok', replayed: false });
  });
});

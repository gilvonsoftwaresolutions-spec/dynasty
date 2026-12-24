import { describe, expect, it } from 'vitest';
import type { ServiceExtensionRegistry } from '../ports/extension.js';
import type { IdempotencyStore } from '../ports/idempotency.js';
import type { PromoValidator } from '../ports/promo.js';
import type { Quote, QuoteProvider } from '../ports/quote.js';
import type { RequestParties } from '../ports/requestParties.js';
import type { ServiceGuard } from '../ports/serviceGuard.js';
import type { ServiceExtension } from '../ports/extension.js';
import type { ServiceType } from '../statuses.js';

export interface QuoteSetup {
  port: QuoteProvider;
  customerId: string;
  validQuote: Quote;
  expiredQuote: Quote;
}

/** `create` returns a provider that already holds one valid and one expired quote of the same customer. */
export function describeQuoteProviderContract(name: string, create: () => QuoteSetup): void {
  describe(`${name} satisfies the QuoteProvider contract`, () => {
    it('returns a valid quote for its customer', async () => {
      const { port, customerId, validQuote } = create();
      expect(await port.getValidQuote(validQuote.id, customerId)).toEqual(validQuote);
    });

    it('refuses an expired quote with QUOTE_EXPIRED', async () => {
      const { port, customerId, expiredQuote } = create();
      await expect(port.getValidQuote(expiredQuote.id, customerId)).rejects.toMatchObject({
        code: 'QUOTE_EXPIRED',
      });
    });

    it('refuses a quote that was already used with QUOTE_EXPIRED', async () => {
      const { port, customerId, validQuote } = create();
      await port.markConsumed(validQuote.id, 'request-1');
      await expect(port.getValidQuote(validQuote.id, customerId)).rejects.toMatchObject({
        code: 'QUOTE_EXPIRED',
      });
    });

    it('answers NOT_FOUND for an unknown quote or another customer', async () => {
      const { port, customerId, validQuote } = create();
      await expect(port.getValidQuote('unknown', customerId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(port.getValidQuote(validQuote.id, 'someone-else')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('marking a quote used twice for the same request changes nothing', async () => {
      const { port, validQuote } = create();
      await port.markConsumed(validQuote.id, 'request-1');
      await expect(port.markConsumed(validQuote.id, 'request-1')).resolves.toBeUndefined();
    });
  });
}

export interface ServiceGuardSetup {
  port: ServiceGuard;
  active: ServiceType;
  inactive: ServiceType;
}

export function describeServiceGuardContract(name: string, create: () => ServiceGuardSetup): void {
  describe(`${name} satisfies the ServiceGuard contract`, () => {
    it('lets an active service through', async () => {
      const { port, active } = create();
      await expect(port.assertActive(active)).resolves.toBeUndefined();
    });

    it('refuses an inactive service with SERVICE_INACTIVE', async () => {
      const { port, inactive } = create();
      await expect(port.assertActive(inactive)).rejects.toMatchObject({ code: 'SERVICE_INACTIVE' });
    });
  });
}

export interface RequestPartiesSetup {
  port: RequestParties;
  requestId: string;
  customerId: string;
  providerId: string;
  strangerId: string;
}

export function describeRequestPartiesContract(
  name: string,
  create: () => RequestPartiesSetup,
): void {
  describe(`${name} satisfies the RequestParties contract`, () => {
    it('returns who takes part in a request', async () => {
      const { port, requestId, customerId, providerId } = create();
      expect(await port.get(requestId)).toMatchObject({ requestId, customerId, providerId });
    });

    it('says yes for the customer and provider, no for a stranger', async () => {
      const { port, requestId, customerId, providerId, strangerId } = create();
      expect(await port.isParty(requestId, customerId)).toBe(true);
      expect(await port.isParty(requestId, providerId)).toBe(true);
      expect(await port.isParty(requestId, strangerId)).toBe(false);
    });

    it('lists the requests of a provider, and none for a stranger or another part', async () => {
      const { port, requestId, providerId, strangerId } = create();
      expect(await port.listRequestIds(providerId, 'provider')).toEqual([requestId]);
      expect(await port.listRequestIds(providerId, 'restaurant')).toEqual([]);
      expect(await port.listRequestIds(strangerId, 'provider')).toEqual([]);
    });

    it('returns null and false for a request that does not exist', async () => {
      const { port, customerId } = create();
      expect(await port.get('unknown')).toBeNull();
      expect(await port.isParty('unknown', customerId)).toBe(false);
    });
  });
}

export function describePromoValidatorContract(name: string, create: () => PromoValidator): void {
  describe(`${name} satisfies the PromoValidator contract`, () => {
    it('never gives a discount below 0 or above the amount', async () => {
      const port = create();
      for (const amount of [0, 1, 500, 100_000]) {
        for (const result of [
          await port.reserve('ANYCODE', 'customer-1', `request-${amount}`, amount),
          await port.apply('ANYCODE', 'customer-1', amount),
        ]) {
          expect(Number.isInteger(result.discountAmount)).toBe(true);
          expect(result.discountAmount).toBeGreaterThanOrEqual(0);
          expect(result.discountAmount).toBeLessThanOrEqual(amount);
        }
      }
    });

    it('reserving twice for the same request returns the same result', async () => {
      const port = create();
      const first = await port.reserve('ANYCODE', 'customer-1', 'request-1', 1000);
      const second = await port.reserve('ANYCODE', 'customer-1', 'request-1', 1000);
      expect(second).toEqual(first);
    });
  });
}

export interface ExtensionRegistrySetup {
  registry: ServiceExtensionRegistry;
  /** Makes an extension for a service type; its hooks must record or otherwise show they ran. */
  makeExtension: (serviceType: ServiceType) => ServiceExtension;
  /** Tells which hooks have run on an extension made by `makeExtension`. */
  hooksRun: (extension: ServiceExtension) => string[];
}

export function describeServiceExtensionRegistryContract(
  name: string,
  create: () => ExtensionRegistrySetup,
): void {
  describe(`${name} satisfies the ServiceExtensionRegistry contract`, () => {
    it('returns the extension registered for a service type, and nothing for others', () => {
      const { registry, makeExtension } = create();
      const parcel = makeExtension('parcel');
      registry.register(parcel);
      expect(registry.get('parcel')).toBe(parcel);
      expect(registry.get('food')).toBeUndefined();
    });

    it('refuses a second extension for the same service type', () => {
      const { registry, makeExtension } = create();
      registry.register(makeExtension('ride'));
      expect(() => registry.register(makeExtension('ride'))).toThrow();
    });

    it('runs the create, read and cancel hooks', async () => {
      const { registry, makeExtension, hooksRun } = create();
      const extension = makeExtension('food');
      registry.register(extension);
      const context = { requestId: 'request-1', customerId: 'customer-1' };
      await registry.get('food')?.onCreate(context);
      await registry.get('food')?.onRead(context);
      await registry.get('food')?.onCancel(context);
      expect(hooksRun(extension)).toEqual(['create', 'read', 'cancel']);
    });
  });
}

export function describeIdempotencyStoreContract(
  name: string,
  create: () => IdempotencyStore,
): void {
  describe(`${name} satisfies the IdempotencyStore contract`, () => {
    it('runs the operation once and replays the first result for the same key', async () => {
      const port = create();
      let runs = 0;
      const operation = async () => ({ id: ++runs });
      const first = await port.execute('create-request', 'key-1', operation);
      const second = await port.execute('create-request', 'key-1', operation);
      expect(runs).toBe(1);
      expect(first).toEqual({ result: { id: 1 }, replayed: false });
      expect(second).toEqual({ result: { id: 1 }, replayed: true });
    });

    it('treats a different key or a different scope as a new request', async () => {
      const port = create();
      let runs = 0;
      const operation = async () => ++runs;
      await port.execute('create-request', 'key-1', operation);
      await port.execute('create-request', 'key-2', operation);
      await port.execute('create-payment', 'key-1', operation);
      expect(runs).toBe(3);
    });

    it('runs the operation once when the same key arrives at the same time', async () => {
      const port = create();
      let runs = 0;
      const operation = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return ++runs;
      };
      const [a, b] = await Promise.all([
        port.execute('create-request', 'key-1', operation),
        port.execute('create-request', 'key-1', operation),
      ]);
      expect(runs).toBe(1);
      expect(a.result).toBe(b.result);
      expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    });

    it('refuses the same key for a different request with CONFLICT', async () => {
      const port = create();
      let runs = 0;
      const operation = async () => ++runs;
      await port.execute('create-request', 'key-1', operation, 'one');
      await expect(port.execute('create-request', 'key-1', operation, 'two')).rejects.toMatchObject(
        {
          code: 'CONFLICT',
        },
      );
      expect(await port.execute('create-request', 'key-1', operation, 'one')).toEqual({
        result: 1,
        replayed: true,
      });
      expect(runs).toBe(1);
    });

    it('refuses an empty key', async () => {
      await expect(create().execute('create-request', '  ', async () => 1)).rejects.toThrow();
    });
  });
}

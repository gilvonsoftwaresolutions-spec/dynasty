import { DomainError, REQUEST_STATUSES, type RequestStatus } from '@dm/contracts';
import type { Transaction } from '@dm/platform';
import { beforeEach, describe, expect, it } from 'vitest';
import { expireUnpaid } from '../application/expiry.js';
import { paymentSucceededConsumer } from '../application/payment-succeeded.js';
import {
  RequestStatusService,
  type StatusStore,
  type VersionedRequest,
} from '../application/status.js';
import { STATUS_EVENT, TRANSITIONS } from '../domain/status-machine.js';

// Written out here on purpose: a change to the table must be made in two places.
const ALLOWED = [
  'pending_payment>confirmed',
  'pending_payment>cancelled',
  'pending_payment>expired',
  'confirmed>assigned',
  'confirmed>cancelled',
  'confirmed>failed',
  'assigned>in_progress',
  'assigned>cancelled',
  'assigned>failed',
  'in_progress>completed',
  'in_progress>cancelled',
  'in_progress>failed',
];
const pairs = REQUEST_STATUSES.flatMap((from) => REQUEST_STATUSES.map((to) => [from, to] as const));
const id = '11111111-1111-4111-8111-111111111111';

let saved: VersionedRequest;
let moves: RequestStatus[];
/** Run between the reading and the writing, as a second caller would. */
let meanwhile: (() => void) | undefined;

const request = (status: RequestStatus): VersionedRequest => ({
  id,
  customerId: 'c1',
  serviceType: 'parcel',
  status,
  quoteId: 'q1',
  amount: 350,
  createdAt: '2026-12-22T00:00:00Z',
  version: 1,
});
const store: StatusStore = {
  find: async (requestId) => (requestId === saved.id ? { ...saved } : undefined),
  move: async (current, to) => {
    meanwhile?.();
    meanwhile = undefined;
    if (current.version !== saved.version) return undefined;
    saved = { ...saved, status: to, version: saved.version + 1 };
    moves.push(to);
    return { ...saved };
  },
  findUnpaid: async (serviceType) =>
    serviceType === saved.serviceType && saved.status === 'pending_payment' ? [{ ...saved }] : [],
};
const statuses = new RequestStatusService(store);
const code = async (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: unknown) => (error as DomainError).code,
  );
const other = (status: RequestStatus) => () => {
  saved = { ...saved, status, version: saved.version + 1 };
};

beforeEach(() => {
  saved = request('pending_payment');
  moves = [];
  meanwhile = undefined;
});

describe('request status state machine', () => {
  it('has exactly the agreed moves', () => {
    const table = Object.entries(TRANSITIONS).flatMap(([from, tos]) =>
      tos.map((to) => `${from}>${to}`),
    );
    expect(table.sort()).toEqual([...ALLOWED].sort());
  });

  it.each(pairs)('%s to %s', async (from, to) => {
    saved = request(from);
    const result = statuses.change({ requestId: id, to });
    if (from === to) {
      expect((await result).changed).toBe(false);
    } else if (ALLOWED.includes(`${from}>${to}`)) {
      expect(await result).toMatchObject({ changed: true, request: { status: to, version: 2 } });
    } else {
      expect(await code(result)).toBe('INVALID_STATE');
    }
    expect(moves).toHaveLength(from !== to && ALLOWED.includes(`${from}>${to}`) ? 1 : 0);
  });

  it('gives each end state its own event', () => {
    expect(STATUS_EVENT).toEqual({
      confirmed: 'request.confirmed',
      cancelled: 'request.cancelled',
      completed: 'request.completed',
      expired: 'request.expired',
      failed: 'request.failed',
    });
  });

  it('refuses an unknown request', async () => {
    expect(await code(statuses.change({ requestId: 'x', to: 'confirmed' }))).toBe('NOT_FOUND');
  });

  it('answers CONFLICT when another change came first', async () => {
    meanwhile = other('confirmed');
    expect(await code(statuses.change({ requestId: id, to: 'cancelled' }))).toBe('CONFLICT');
    expect(saved.status).toBe('confirmed');
  });

  it('changes nothing when the other caller did the same thing', async () => {
    meanwhile = other('cancelled');
    const result = await statuses.change({ requestId: id, to: 'cancelled' });
    expect(result.changed).toBe(false);
    expect(moves).toEqual([]);
  });
});

describe('payment.succeeded', () => {
  const late: string[] = [];
  const consumer = paymentSucceededConsumer(statuses, (_id, status) => late.push(status));
  const deliver = (payload: Record<string, unknown>) =>
    consumer.handle(
      { id: 'e1', type: 'payment.succeeded', version: 1, occurredAt: '', payload },
      {} as Transaction,
    );
  beforeEach(() => void (late.length = 0));

  it('confirms a request waiting for payment, once', async () => {
    await deliver({ requestId: id });
    await deliver({ requestId: id });
    expect(moves).toEqual(['confirmed']);
    expect(late).toEqual([]);
  });

  it.each(REQUEST_STATUSES.filter((s) => s !== 'pending_payment' && s !== 'confirmed'))(
    'leaves a request that is %s as it is',
    async (status) => {
      saved = request(status);
      await deliver({ requestId: id });
      expect(moves).toEqual([]);
      const over = ['cancelled', 'expired', 'failed'].includes(status);
      expect(late).toEqual(over ? [status] : []);
    },
  );

  it('fails, to be tried again, when the request changed at the same moment', async () => {
    meanwhile = other('expired');
    await expect(deliver({ requestId: id })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it.each([{}, { requestId: 5 }, { requestId: 'abc' }])('refuses %j', async (payload) => {
    await expect(deliver(payload)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(moves).toEqual([]);
  });
});

describe('expiry', () => {
  const windows = async () => [{ serviceType: 'parcel' as const, minutes: 15 }];

  it('expires an unpaid request once', async () => {
    expect(await expireUnpaid(store, statuses, windows)).toBe(1);
    expect(await expireUnpaid(store, statuses, windows)).toBe(0);
    expect(moves).toEqual(['expired']);
  });

  it('leaves a request that was paid at the same moment', async () => {
    meanwhile = other('confirmed');
    expect(await expireUnpaid(store, statuses, windows)).toBe(0);
    expect(saved.status).toBe('confirmed');
  });
});

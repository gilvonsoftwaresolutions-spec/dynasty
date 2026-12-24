import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { createDynastyApi, type ApiRequest } from '@/shared/api/generated/dynasty-api.g';
import { contractPath, generateFromContract, outputPath } from '../tool/generate-api.mjs';

const recorded = () => {
  const requests: ApiRequest[] = [];
  const api = createDynastyApi(async (r) => void requests.push(r));
  return { api, requests };
};

describe('generated API client', () => {
  it('matches the contract (if not: pnpm --filter restaurant_portal generate:api)', async () => {
    expect(await readFile(outputPath, 'utf8')).toBe(await generateFromContract());
  });

  it('has one method for every operation', async () => {
    const spec = JSON.parse(await readFile(contractPath, 'utf8'));
    const ids = Object.values(spec.paths as Record<string, object>).flatMap((path) =>
      Object.values(path).map((op: { operationId: string }) => op.operationId),
    );
    expect(Object.keys(recorded().api).sort()).toEqual(ids.sort());
  });

  it('builds addresses, keeping an id from changing the address', async () => {
    const { api, requests } = recorded();
    await api.postRestaurantOrdersByIdAccept('a/../b?c', { idempotencyKey: 'k1' });
    expect(requests[0]).toEqual({
      method: 'POST',
      path: '/restaurant/orders/a%2F..%2Fb%3Fc/accept',
      idempotencyKey: 'k1',
    });
  });

  it('marks public addresses as needing no token', async () => {
    const { api, requests } = recorded();
    await api.postAuthLogin();
    await api.getMe();
    expect(requests.map((r) => r.authenticated)).toEqual([false, undefined]);
  });
});

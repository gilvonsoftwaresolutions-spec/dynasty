import { DomainError } from '@dm/contracts';
import { describe, expect, it } from 'vitest';
import { statusAfter, type AccountStatus, type StatusAction } from '../domain/account-status.js';

const STATUSES: AccountStatus[] = ['active', 'suspended', 'deactivated', 'deleted'];

/** For each action, the result from each status above. Null is refused. */
const TABLE: Record<StatusAction, (AccountStatus | null)[]> = {
  suspend: ['suspended', 'suspended', 'suspended', null],
  reactivate: ['active', 'active', 'active', null],
  deactivate: ['deactivated', null, 'deactivated', null],
  delete: ['deleted', 'deleted', 'deleted', 'deleted'],
};

describe.each(Object.entries(TABLE) as [StatusAction, (AccountStatus | null)[]][])(
  '%s',
  (action, results) => {
    it.each(STATUSES.map((from, i) => [from, results[i]!] as const))('from %s', (from, to) => {
      if (to) expect(statusAfter(action, from)).toBe(to);
      else expect(() => statusAfter(action, from)).toThrow(DomainError);
    });
  },
);

import { describe, expect, it } from 'vitest';
import { canOpen, mayVisit, menuFor, SECTIONS } from '@/modules/navigation/sections';
import { createDynastyApi, type ApiRequest } from '@/shared/api/generated/dynasty-api.g';
import { STAFF_ROLES, type StaffRole } from '@/shared/session/roles';

const slugs = (...roles: StaffRole[]) =>
  menuFor(roles).flatMap((group) => group.sections.map((s) => s.slug));

// Written out on purpose: a change in the contract that moves a menu item must be noticed.
const EXPECTED: Record<StaffRole, string[]> = {
  admin: [
    ...['assignments', 'tracking', 'parcels', 'food-orders', 'rides'],
    ...['customers', 'providers', 'provider-approvals', 'restaurants', 'restaurant-approvals'],
    ...['cancellations', 'commissions'],
    ...['services', 'pricing', 'service-areas', 'staff', 'settings'],
    ...['reports', 'notifications', 'audit-logs'],
  ],
  ops: [
    ...['assignments', 'tracking', 'sos', 'parcels', 'food-orders', 'rides'],
    ...['customers', 'providers', 'provider-approvals', 'restaurants', 'restaurant-approvals'],
    ...['reports', 'notifications'],
  ],
  finance: [
    ...['payments', 'payment-exceptions', 'cancellations', 'refunds', 'commissions'],
    ...['earnings', 'payouts', 'ledger', 'reconciliation', 'reports'],
  ],
  support: ['customers', 'refunds'],
};

describe('menu by role', () => {
  it.each(STAFF_ROLES)('%s', (role) => {
    expect(slugs(role)).toEqual(EXPECTED[role]);
  });

  it.each(STAFF_ROLES)('%s can visit exactly its menu, also by typing the address', (role) => {
    for (const { slug } of SECTIONS) {
      const allowed = EXPECTED[role].includes(slug);
      expect([slug, mayVisit(`/${slug}`, [role])]).toEqual([slug, allowed]);
      expect([slug, mayVisit(`/${slug}/123`, [role])]).toEqual([slug, allowed]);
    }
  });

  it('adds the menus of several roles together', () => {
    expect(new Set(slugs('finance', 'support'))).toEqual(
      new Set([...EXPECTED.finance, ...EXPECTED.support]),
    );
  });

  it('shows nothing without a staff role', () => {
    expect(menuFor([])).toEqual([]);
    expect(mayVisit('/', [])).toBe(false);
  });

  it('refuses a page that belongs to no section', () => {
    expect(mayVisit('/unknown', ['admin'])).toBe(false);
    expect(mayVisit('/staffing', ['admin'])).toBe(false);
  });

  it('bases every section on a list the website can read without an id', async () => {
    const requests: ApiRequest[] = [];
    const api = createDynastyApi(async (r) => void requests.push(r));
    for (const operation of SECTIONS.flatMap((s) => s.reads)) {
      await (api[operation] as () => Promise<unknown>)();
    }
    expect(requests.filter((r) => r.method !== 'GET' || r.path.includes('undefined'))).toEqual([]);
  });

  it('gives every section its own address and somebody who may open it', () => {
    expect(new Set(SECTIONS.map((s) => s.slug)).size).toBe(SECTIONS.length);
    for (const s of SECTIONS) expect(canOpen(s, STAFF_ROLES as unknown as StaffRole[])).toBe(true);
  });
});

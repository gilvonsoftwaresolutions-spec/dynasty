// The admin menu. Who sees a section is not written here: it comes from the roles the contract
// allows for the address the section reads. Release 2 screens (promotions, referrals, ratings)
// are left out.
import { OPERATION_ROLES } from '@/shared/api/generated/dynasty-api.g';
import type { StaffRole } from '@/shared/session/roles';

export type OperationId = keyof typeof OPERATION_ROLES;

export interface Section {
  /** The address of the screen is `/<slug>`. */
  slug: string;
  label: string;
  /** The guide task that builds the screen. */
  task: number;
  /** The section is shown to a role that may read any of these. */
  reads: readonly OperationId[];
}

export interface SectionGroup {
  label: string;
  sections: readonly Section[];
}

const section = (slug: string, label: string, task: number, ...reads: OperationId[]): Section => ({
  slug,
  label,
  task,
  reads,
});

export const MENU: readonly SectionGroup[] = [
  {
    label: 'Operations',
    sections: [
      section('assignments', 'Assignments', 297, 'getAdminAssignments'),
      section('tracking', 'Live tracking', 311, 'getAdminTrackingLive'),
      section('sos', 'SOS', 310, 'getAdminSos'),
      section('parcels', 'Parcel orders', 294, 'getAdminParcels'),
      section('food-orders', 'Food orders', 295, 'getAdminFoodOrders'),
      section('rides', 'Rides', 296, 'getAdminRides'),
    ],
  },
  {
    label: 'People',
    sections: [
      section('customers', 'Customers', 289, 'getAdminCustomers'),
      section('providers', 'Riders and drivers', 290, 'getAdminProviders'),
      section('provider-approvals', 'Rider and driver approvals', 291, 'getAdminProviders'),
      section('restaurants', 'Restaurants', 292, 'getAdminRestaurants'),
      section('restaurant-approvals', 'Restaurant approvals', 293, 'getAdminRestaurants'),
    ],
  },
  {
    label: 'Money',
    sections: [
      section('payments', 'Payments', 301, 'getAdminPayments'),
      section('payment-exceptions', 'Payment exceptions', 302, 'getAdminPaymentsExceptions'),
      section('cancellations', 'Cancellations', 303, 'getAdminCancellationPolicies'),
      section('refunds', 'Refunds', 304, 'getAdminRefunds'),
      section('commissions', 'Commissions', 305, 'getAdminCommissionRules'),
      section('earnings', 'Earnings', 306, 'getAdminEarnings'),
      section('payouts', 'Payouts', 307, 'getAdminPayouts'),
      section('ledger', 'Ledger', 308, 'getAdminLedger'),
      section('reconciliation', 'Reconciliation', 309, 'getAdminReconciliation'),
    ],
  },
  {
    label: 'Setup',
    sections: [
      section('services', 'Service controls', 298, 'getAdminServices'),
      section('pricing', 'Pricing', 299, 'getAdminPricingHistory'),
      section('service-areas', 'Service areas', 300, 'getAdminServiceAreas'),
      section('staff', 'Staff and roles', 433, 'getAdminStaff', 'getAdminRoles'),
      section('settings', 'Settings', 318, 'getAdminNotificationTemplates'),
    ],
  },
  {
    label: 'Records',
    sections: [
      section(
        'reports',
        'Reports',
        316,
        'getAdminReportsOrders',
        'getAdminReportsDeliveryTimes',
        'getAdminReportsPerformance',
        'getAdminReportsPayments',
        'getAdminReportsRefunds',
        'getAdminReportsRevenue',
      ),
      section('notifications', 'Notifications', 431, 'getAdminNotifications'),
      section('audit-logs', 'Audit logs', 317, 'getAdminAudit'),
    ],
  },
];

export const SECTIONS: readonly Section[] = MENU.flatMap((group) => group.sections);

export function canOpen(section: Section, roles: readonly StaffRole[]): boolean {
  return section.reads.some((operation) => {
    const allowed: readonly string[] = OPERATION_ROLES[operation];
    return roles.some((role) => allowed.includes(role));
  });
}

/** The menu for these roles, without empty groups. */
export function menuFor(roles: readonly StaffRole[]): SectionGroup[] {
  return MENU.map((group) => ({
    ...group,
    sections: group.sections.filter((s) => canOpen(s, roles)),
  })).filter((group) => group.sections.length > 0);
}

/**
 * Whether these roles may open the page at `path`. Home is for all staff. A page that belongs to
 * no section is refused, so a new screen cannot be added without saying who may see it.
 */
export function mayVisit(path: string, roles: readonly StaffRole[]): boolean {
  if (path === '/') return roles.length > 0;
  const found = SECTIONS.find((s) => path === `/${s.slug}` || path.startsWith(`/${s.slug}/`));
  return found !== undefined && canOpen(found, roles);
}

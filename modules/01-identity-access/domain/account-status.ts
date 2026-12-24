import { DomainError } from '@dm/contracts';

/** `deactivated`: switched off by its owner. `deleted`: marked as deleted, and final. */
export type AccountStatus = 'active' | 'suspended' | 'deactivated' | 'deleted';

export type StatusAction = 'suspend' | 'reactivate' | 'deactivate' | 'delete';

export const REASON_MAX_LENGTH = 500;

/** The status each action leads to, and the statuses it may start from. */
const ACTIONS: Record<StatusAction, { to: AccountStatus; from: readonly AccountStatus[] }> = {
  suspend: { to: 'suspended', from: ['active', 'deactivated'] },
  reactivate: { to: 'active', from: ['suspended', 'deactivated'] },
  // Not from suspended: that would let a suspension be replaced by a weaker state.
  deactivate: { to: 'deactivated', from: ['active'] },
  delete: { to: 'deleted', from: ['active', 'suspended', 'deactivated'] },
};

/**
 * The status after the action. The same status means there is nothing to do (the request was
 * sent before). Throws INVALID_STATE if the action is not possible.
 */
export function statusAfter(action: StatusAction, current: AccountStatus): AccountStatus {
  const { to, from } = ACTIONS[action];
  if (current === to || from.includes(current)) return to;
  throw new DomainError('INVALID_STATE', `This account is ${current}`);
}

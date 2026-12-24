import { DomainError, type EventEnvelope } from '@dm/contracts';
import type { EventConsumer, Transaction } from '@dm/platform';
import type { RequestStatusService } from './status.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confirms a paid request. PROPOSED: the payload of payment.succeeded is `{ requestId }`; task 108
 * must send it. Module 12 has already checked the amount.
 */
export function paymentSucceededConsumer(
  statuses: RequestStatusService,
  /** Told when money arrived for a request that is over. Refunds belong to Modules 12 and 13. */
  onTooLate: (requestId: string, status: string) => void = () => {},
): EventConsumer {
  return {
    name: 'm06.confirm-paid-request',
    types: ['payment.succeeded'],
    async handle(event: EventEnvelope, tx: Transaction) {
      const { requestId } = event.payload;
      if (typeof requestId !== 'string' || !UUID.test(requestId)) {
        throw new DomainError('VALIDATION_FAILED', 'The event names no request');
      }
      try {
        await statuses.change({ requestId, to: 'confirmed', tx });
      } catch (error) {
        if (!(error instanceof DomainError) || error.code !== 'INVALID_STATE') throw error;
        // Already past pending_payment. If it moved on normally, there is nothing to do.
        const request = await statuses.current(requestId, tx);
        if (['cancelled', 'expired', 'failed'].includes(request.status)) {
          onTooLate(requestId, request.status);
        }
      }
    },
  };
}

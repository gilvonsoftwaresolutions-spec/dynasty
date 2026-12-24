import { createPool, type EventConsumer } from '@dm/platform';
import { Logger } from '@nestjs/common';
import { expireUnpaid, type PaymentWindows } from '../application/expiry.js';
import { paymentSucceededConsumer } from '../application/payment-succeeded.js';
import { RequestStatusService } from '../application/status.js';
import { PgStatusStore } from '../infrastructure/pg-status-store.js';

/** How often the worker looks for unpaid requests. */
const SWEEP_MS = 30_000;

/** What the background worker runs for this module. */
export function createRequestStatusWorker(options: {
  database: string;
  paymentWindows: PaymentWindows;
  intervalMs?: number;
}) {
  const logger = new Logger('RequestStatus');
  const pool = createPool(options.database);
  const store = new PgStatusStore(pool);
  const statuses = new RequestStatusService(store);
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<unknown> = Promise.resolve();
  let stopped = true;

  const sweep = () => expireUnpaid(store, statuses, options.paymentWindows);
  const tick = () => {
    running = sweep()
      .catch((error: unknown) => {
        const name = error instanceof Error ? error.name : typeof error;
        logger.error(`Could not expire unpaid requests (${name}). Will try again.`);
      })
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, options.intervalMs ?? SWEEP_MS);
      });
  };

  const consumers: EventConsumer[] = [
    paymentSucceededConsumer(statuses, (requestId, status) =>
      logger.warn(`Payment received for request ${requestId}, which is ${status}`),
    ),
  ];

  return {
    consumers,
    sweep,
    start(): void {
      if (!stopped) return;
      stopped = false;
      tick();
    },
    /** Waits for the sweep in progress. */
    async close(): Promise<void> {
      stopped = true;
      clearTimeout(timer);
      await running;
      await pool.end();
    },
  };
}

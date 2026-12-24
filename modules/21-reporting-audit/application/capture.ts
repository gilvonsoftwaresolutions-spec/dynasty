// Turns announced events into log entries. The worker runs it.
import type { EventConsumer } from '@dm/platform';
import { entriesFor, RECORDED_EVENTS } from '../domain/event-mapping.js';
import { recordActivity, recordAudit } from '../infrastructure/record.js';

export function createAuditConsumer(): EventConsumer {
  return {
    // Stored in consumed_events: never rename it.
    name: 'm21-audit-capture',
    types: RECORDED_EVENTS,
    async handle(event, tx) {
      const entries = entriesFor(event);
      if (!entries) return;
      await recordAudit(tx, entries.audit);
      if (entries.activity) await recordActivity(tx, entries.activity);
    },
  };
}

import { createCatalogueReader } from '@dm/m05-service-catalogue';
import { createRequestStatusWorker } from '@dm/m06-service-requests';
import { createAuditConsumer } from '@dm/m21-reporting-audit';
import type { EventConsumer } from '@dm/platform';

/** Each module adds its consumers and timed work here as it is built. */
export function createConsumers(databaseUrl: string) {
  const catalogue = createCatalogueReader(databaseUrl);
  const requests = createRequestStatusWorker({
    database: databaseUrl,
    paymentWindows: async () =>
      (await catalogue.list()).map(({ type, settings }) => ({
        serviceType: type,
        minutes: settings.paymentWindowMinutes,
      })),
  });
  const consumers: readonly EventConsumer[] = [...requests.consumers, createAuditConsumer()];

  return {
    consumers,
    start: () => requests.start(),
    async close(): Promise<void> {
      await requests.close();
      await catalogue.close();
    },
  };
}

import { SERVICE_TYPES, type ServiceType } from '@dm/contracts';
import { createPool, type SqlExecutor } from '@dm/platform';
import type { CatalogueStore, Service } from '../application/catalogue.js';

export class PgCatalogueStore implements CatalogueStore {
  constructor(private readonly db: SqlExecutor) {}

  async list(): Promise<Service[]> {
    const { rows } = await this.db.query(
      `SELECT t.code, t.name, s.is_active, s.offer_timeout_seconds, s.max_offers,
              s.payment_window_minutes, s.provider_location_stale_after_seconds, s.updated_at
       FROM service_types t JOIN service_settings s ON s.service_type = t.code
       ORDER BY array_position($1::text[], t.code)`,
      [SERVICE_TYPES],
    );
    return rows.map((row) => ({
      type: row['code'] as ServiceType,
      name: row['name'] as string,
      active: row['is_active'] as boolean,
      settings: {
        offerTimeoutSeconds: row['offer_timeout_seconds'] as number,
        maxOffers: row['max_offers'] as number,
        paymentWindowMinutes: row['payment_window_minutes'] as number,
        providerLocationStaleAfterSeconds: row['provider_location_stale_after_seconds'] as number,
      },
      updatedAt: (row['updated_at'] as Date).toISOString(),
    }));
  }
}

/** Reads the catalogue from outside this module's own addresses. Close it when done. */
export function createCatalogueReader(database: string): CatalogueStore & {
  close(): Promise<void>;
} {
  const pool = createPool(database);
  const store = new PgCatalogueStore(pool);
  return { list: () => store.list(), close: () => pool.end() };
}

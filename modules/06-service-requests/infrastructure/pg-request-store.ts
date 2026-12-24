import { randomUUID } from 'node:crypto';
import { createEnvelope } from '@dm/contracts';
import { inTransaction, publishEvent } from '@dm/platform';
import type {
  AlsoWrite,
  NewRequest,
  RequestStore,
  ServiceRequest,
} from '../application/requests.js';

type Pool = Parameters<typeof inTransaction>[0];

export const COLUMNS = 'id, customer_id, service_type, status, quote_id, amount, created_at';

export const toRequest = (row: Record<string, unknown>): ServiceRequest => ({
  id: row['id'] as string,
  customerId: row['customer_id'] as string,
  serviceType: row['service_type'] as ServiceRequest['serviceType'],
  status: row['status'] as ServiceRequest['status'],
  quoteId: row['quote_id'] as string,
  amount: row['amount'] as number,
  createdAt: (row['created_at'] as Date).toISOString(),
});

export class PgRequestStore implements RequestStore {
  constructor(private readonly pool: Pool) {}

  async findById(requestId: string): Promise<ServiceRequest | undefined> {
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS} FROM service_requests WHERE id = $1`,
      [requestId],
    );
    return rows[0] && toRequest(rows[0]);
  }

  async findByQuote(quoteId: string): Promise<ServiceRequest | undefined> {
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS} FROM service_requests WHERE quote_id = $1`,
      [quoteId],
    );
    return rows[0] && toRequest(rows[0]);
  }

  async insert(request: NewRequest, alsoWrite: AlsoWrite): Promise<ServiceRequest | undefined> {
    return inTransaction(this.pool, async (tx) => {
      // Waits for another transaction using the same quote, then does nothing if it was saved.
      const { rows } = await tx.query(
        `INSERT INTO service_requests (id, customer_id, service_type, quote_id, amount, promo_code)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (quote_id) DO NOTHING RETURNING ${COLUMNS}`,
        [
          request.id,
          request.customerId,
          request.serviceType,
          request.quoteId,
          request.amount,
          request.promoCode,
        ],
      );
      if (!rows[0]) return undefined;
      const saved = toRequest(rows[0]);
      await publishEvent(
        tx,
        createEnvelope({
          id: randomUUID(),
          type: 'request.created',
          occurredAt: new Date().toISOString(),
          payload: {
            requestId: saved.id,
            customerId: saved.customerId,
            serviceType: saved.serviceType,
            amount: saved.amount,
          },
        }),
      );
      await alsoWrite(tx, saved);
      return saved;
    });
  }
}

import type { PageParams } from '@dm/platform';
import type { AuditRecord } from '../domain/entries.js';

/** Every filter given must match exactly. Times are included in the range. */
export interface AuditFilter {
  actorId?: string | undefined;
  action?: string | undefined;
  entityType?: string | undefined;
  entityId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

export interface AuditSearch {
  /** Newest first. */
  search(filter: AuditFilter, page: PageParams): Promise<{ entries: AuditRecord[]; total: number }>;
}

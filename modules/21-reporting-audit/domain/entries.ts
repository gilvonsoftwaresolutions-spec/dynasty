// The two kinds of log entry.

export interface AuditEntry {
  /** Who did it. Null when the system did, or nobody can say. */
  actorId: string | null;
  /** What was done, in lower case, such as `role.changed`. */
  action: string;
  /** What it was done to, such as `user` or `request`. */
  entityType: string;
  entityId: string;
  /** Only the values concerned. Secrets and personal data are hidden before they are saved. */
  before?: object | null;
  after?: object | null;
  /** Left out: now. */
  occurredAt?: Date | string;
  /** Left out: the id of the request being handled. */
  correlationId?: string | null;
  /** An id of what caused the entry, such as an event id. The same one is recorded once. */
  sourceId?: string;
}

export interface ActivityEntry {
  /** Whose history this is. The user sees the entry, so `details` must name nobody else. */
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: object | null;
  occurredAt?: Date | string;
  /** The same source is recorded once for each user. */
  sourceId?: string;
}

/** An entry as staff read it. */
export interface AuditRecord {
  id: string;
  occurredAt: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  correlationId: string | null;
}

export interface ActivityRecord {
  id: string;
  occurredAt: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown> | null;
}

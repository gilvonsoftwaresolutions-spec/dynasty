// Public interface of Module 21: Reporting and Audit.
// Other modules may import only what is exported here.
export const MODULE_ID = '21';

// Task 215: record who did what (in your own transaction), and search it.
export { recordActivity, recordAudit } from './infrastructure/record.js';
export type { ActivityEntry, ActivityRecord, AuditEntry, AuditRecord } from './domain/entries.js';
export { createActivityReader } from './infrastructure/pg-activity-reader.js';
export { createAuditConsumer } from './application/capture.js';
export { AuditModule, type AuditOptions } from './presentation/audit.module.js';
export type { AuditFilter, AuditSearch } from './application/audit-search.js';

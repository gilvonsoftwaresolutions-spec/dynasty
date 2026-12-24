// Public interface of Module 06: Service Request Management.
// Other modules may import only what is exported here.
export const MODULE_ID = '06';

// Task 41: request creation.
export {
  ServiceRequestsModule,
  type ServiceRequestsOptions,
} from './presentation/requests.module.js';
export {
  RequestsService,
  type Created,
  type CreateRequest,
} from './application/requests.service.js';
export type { AlsoWrite, RequestStore, ServiceRequest } from './application/requests.js';
export type { Caller, CallerResolver } from './presentation/customer.guard.js';

// Task 45: request detail and history. `parties` of the module options says who serves a request.
export type { HistoryEntry, RequestReader, RequestScope, Viewer } from './application/views.js';

// Task 47: modules 07, 08 and 09 attach their own details here.
export { ServiceExtensions } from './application/extensions.js';
export type { RequestWithDetails } from './application/requests.service.js';

// Task 43: the status state machine. Every status change goes through RequestStatusService.
export {
  RequestStatusService,
  type Changed,
  type StatusChange,
  type StatusStore,
  type VersionedRequest,
} from './application/status.js';
export { TRANSITIONS } from './domain/status-machine.js';
export type { PaymentWindows } from './application/expiry.js';
export { createRequestStatusWorker } from './presentation/status.worker.js';

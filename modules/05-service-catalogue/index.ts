// Public interface of Module 05: Service Catalogue and Activation.
// Other modules may import only what is exported here.
export const MODULE_ID = '05';

// Task 34: the service catalogue.
export {
  ServiceCatalogueModule,
  type ServiceCatalogueOptions,
} from './presentation/catalogue.module.js';
export type { CatalogueStore, Service } from './application/catalogue.js';
// Task 43 (Module 06) reads the payment window of each service through this.
export { createCatalogueReader } from './infrastructure/pg-catalogue-store.js';
export type { Caller, CallerResolver } from './presentation/admin.guard.js';

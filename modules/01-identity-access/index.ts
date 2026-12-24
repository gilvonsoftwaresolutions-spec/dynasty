// Public interface of Module 01: Identity and Access.
// Other modules may import only what is exported here.
export const MODULE_ID = '01';

// Task 1: registration and login.
export { IdentityModule, type IdentityOptions } from './presentation/identity.module.js';
export type { Account, AccountStore } from './application/accounts.js';

// Tasks 2 and 3: email and phone verification.
export type { VerificationStore } from './application/code-verification.js';

// Task 4: password reset and change.
export type { PasswordStore } from './application/password.service.js';
export type { Caller, CallerResolver } from './presentation/signed-in.guard.js';

// Task 5: access and refresh tokens.
export { createSignIn, type SignIn, type SignInOptions } from './presentation/sign-in.js';
export type { SessionStore, SessionTokens } from './application/sessions.js';

// Task 6: roles and permissions. The application switches `PermissionGuard` on for every address.
export { PermissionGuard } from './presentation/permission.guard.js';
export { PgAccessStore } from './infrastructure/pg-access-store.js';
export { permissionFor, PERMISSIONS, type PermissionCode } from './domain/permissions.js';
export type { AccessStore } from './application/access.js';
export type { StaffStore } from './application/staff.js';
export { createFirstAdmin } from './presentation/first-admin.js';

// Task 7: suspension, deactivation and the soft delete that task 15 uses.
export { markAccountDeleted } from './infrastructure/pg-account-status-store.js';
export type { AccountStatus } from './domain/account-status.js';
export type { AccountStatusStore, StatusChange } from './application/account-status.js';

// Task 8: the second sign-in factor of staff. `createSignIn` enforces it.
export type { MfaStore } from './application/mfa.service.js';

// Task 9: the devices of a user, for push messages (Module 16).
export type { DeviceDirectory } from './application/devices.js';
export { createDeviceDirectory } from './presentation/device-directory.js';

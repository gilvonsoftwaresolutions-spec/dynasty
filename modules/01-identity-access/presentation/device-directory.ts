import { createPool } from '@dm/platform';
import type { DeviceDirectory } from '../application/devices.js';
import { PgDeviceStore } from '../infrastructure/pg-device-store.js';

/** For Module 16. Call `close` when the process stops. */
export function createDeviceDirectory(
  databaseUrl: string,
): DeviceDirectory & { close(): Promise<void> } {
  const pool = createPool(databaseUrl);
  const store = new PgDeviceStore(pool);
  return {
    tokensFor: (userId) => store.tokensFor(userId),
    forget: (tokens) => store.forget(tokens),
    close: () => pool.end(),
  };
}

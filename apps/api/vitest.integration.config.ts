import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  test: {
    globals: true,
    include: ['test/**/*.int-spec.ts'],
    // Several tests do many deliberately slow password hashes: too slow for 5 seconds on one CPU.
    testTimeout: 30_000,
  },
});

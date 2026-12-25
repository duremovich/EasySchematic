import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    setupFiles: ['src/test-setup/noSessionStorage.ts'],
    // The first test in a file that imports the store also pays for loading it: 2 to 4 s
    // on an idle machine, which passes the default 5 s limit when the machine is busy.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

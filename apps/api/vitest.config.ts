import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Integration tests create a database (and Redis queues) per file.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

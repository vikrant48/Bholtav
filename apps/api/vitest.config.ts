import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Integration tests create a database (and Redis queues) per file.
    testTimeout: 30_000,
    // Creating and migrating that database takes about a second alone, but far longer when every
    // workspace's tests hit the same PostgreSQL at once (CREATE/DROP DATABASE force checkpoints).
    hookTimeout: 180_000,
  },
});

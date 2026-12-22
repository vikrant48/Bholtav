import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // Integration tests create a database (and Redis queues) per file.
    testTimeout: 30_000,
    // Creating and migrating a database takes about 1 s alone, but much longer when every
    // workspace's tests create databases on the same server at once (forced checkpoints).
    hookTimeout: 180_000,
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // The e2e file creates and migrates its own database. That takes seconds alone, but far longer
    // when every workspace's tests hit the same PostgreSQL at once (CREATE/DROP DATABASE force
    // checkpoints), so hooks get the same budget as in apps/api and apps/worker.
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});

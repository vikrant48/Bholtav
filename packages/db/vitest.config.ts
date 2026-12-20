import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Integration tests create their own temporary databases; give them time on slow machines.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

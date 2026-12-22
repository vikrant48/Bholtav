import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Integration tests create their own temporary databases; give them time on slow machines.
    // A fresh database + every migration takes ~1 s alone, but over a minute when the whole
    // monorepo runs its tests at once (CREATE/DROP DATABASE force checkpoints on the shared server).
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});

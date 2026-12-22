import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Each test file starts its own jsdom worker (~2 s). `pnpm test` at the root runs every
    // workspace's tests at once; one worker per core here as well overloads the machine until
    // vitest gives up starting workers (60 s, not configurable). Half the cores is enough.
    maxWorkers: '50%',
  },
});

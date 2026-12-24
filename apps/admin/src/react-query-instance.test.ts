// @bholtav/api-client/react-query is resolved from packages/api-client, whose @tanstack/react-query
// is bound to apps/mobile's React version (see packages/api-client/README.md). This app has its own
// @tanstack/react-query (bound to its own React) and calls the plain SDK functions with it, so it
// must never import '@bholtav/api-client/react-query' while the React versions differ: the bundle
// would hold two React Query copies with separate contexts ("No QueryClient set").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const SRC = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('TanStack Query from @bholtav/api-client', () => {
  it('is only used with the same React as the api-client copy', () => {
    const appReact = require.resolve('react');
    const apiClientQuery = require.resolve('@tanstack/react-query', {
      paths: [require.resolve('@bholtav/api-client')],
    });
    const apiClientReact = require.resolve('react', { paths: [apiClientQuery] });
    const importers = sourceFiles(SRC).filter((file) =>
      readFileSync(file, 'utf8').includes("'@bholtav/api-client/react-query'"),
    );

    if (apiClientReact !== appReact) {
      // Use '@tanstack/react-query' directly with the SDK functions instead.
      expect(importers).toEqual([]);
    }
  });
});

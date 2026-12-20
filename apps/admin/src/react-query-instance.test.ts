// @bholtav/api-client/react-query is resolved from packages/api-client, whose @tanstack/react-query
// is bound to apps/mobile's React version (see packages/api-client/README.md). If this app used it
// with a different React, the bundle would hold two React Query copies with separate contexts
// ("No QueryClient set"). This test fails as soon as that combination appears.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

describe('TanStack Query from @bholtav/api-client', () => {
  it('is only used with the same React as the api-client copy', () => {
    const appReact = require.resolve('react');
    const apiClientQuery = require.resolve('@tanstack/react-query', {
      paths: [require.resolve('@bholtav/api-client')],
    });
    const apiClientReact = require.resolve('react', { paths: [apiClientQuery] });

    const pkg = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as PackageJson;
    const usesReactQuery =
      pkg.dependencies?.['@tanstack/react-query'] !== undefined ||
      pkg.devDependencies?.['@tanstack/react-query'] !== undefined;

    if (usesReactQuery) {
      // Align this app's React with apps/mobile (or change how api-client resolves react-query).
      expect(apiClientReact).toBe(appReact);
    } else {
      expect(usesReactQuery).toBe(false);
    }
  });
});

import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit generates the "up" SQL of each migration from the schema. It reads the compiled
 * schema (dist/) because its loader cannot follow the `.js` import specifiers of the TypeScript
 * sources; `pnpm --filter @bholtav/db generate` builds first. Every generated migration needs a
 * hand-written `<tag>.down.sql` next to it (see README.md).
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './dist/schema/index.js',
  out: './migrations',
  strict: true,
  verbose: true,
});

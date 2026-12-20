// Fails if generated files on disk do not match the code they are generated from:
// - the OpenAPI document and the API client (from the API code; fix: `pnpm api:generate`);
// - the database migrations (from the Drizzle schema in packages/db; fix: `pnpm db:generate`,
//   then write the new migration's `.down.sql`).
// Used by CI (where the checkout holds exactly the committed files) and by `pnpm check:generated`.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');

const GENERATORS = [
  {
    name: 'API client',
    // --force: regenerate even if Turborepo has the outputs cached.
    command: 'pnpm turbo run generate --filter=@bholtav/api-client --force',
    dirs: ['apps/api/openapi', 'packages/api-client/src/generated'],
    fix: 'Usually the API itself does not build: fix that, then run `pnpm api:generate`.',
    outdated: 'They have now been regenerated: review and commit them.',
  },
  {
    name: 'database migrations',
    command: 'pnpm turbo run generate --filter=@bholtav/db',
    dirs: ['packages/db/migrations'],
    fix:
      'drizzle-kit may be asking a question (e.g. whether a column was renamed): run ' +
      '`pnpm db:generate` in a terminal and answer it.',
    outdated:
      'The Drizzle schema changed without a migration. One has now been generated: review it, ' +
      'write its `.down.sql`, and commit both (see packages/db/README.md).',
  },
];

/** Map of repo-relative path → SHA-256 of every file under the given directories. */
function snapshot(dirs) {
  const hashes = new Map();
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
        hashes.set(relative(root, path).replaceAll('\\', '/'), hash);
      }
    }
  };
  for (const dir of dirs) walk(join(root, dir));
  return hashes;
}

let failed = false;
for (const generator of GENERATORS) {
  const before = snapshot(generator.dirs);
  // Fixed command strings (no user input), run through the shell so `pnpm` resolves on Windows.
  // No stdin and a time limit: an interactive prompt must fail the check, not hang it.
  try {
    execSync(generator.command, {
      cwd: root,
      stdio: ['ignore', 'inherit', 'inherit'],
      timeout: 5 * 60_000,
    });
  } catch {
    console.error(
      `\nRegenerating the ${generator.name} failed (see the output above). ${generator.fix}`,
    );
    failed = true;
    continue;
  }
  const after = snapshot(generator.dirs);

  const changed = [];
  for (const [path, hash] of after) {
    if (!before.has(path)) changed.push(`added:    ${path}`);
    else if (before.get(path) !== hash) changed.push(`changed:  ${path}`);
  }
  for (const path of before.keys()) {
    if (!after.has(path)) changed.push(`removed:  ${path}`);
  }

  if (changed.length > 0) {
    console.error(
      `\nThe generated ${generator.name} files were out of date:\n  ${changed.sort().join('\n  ')}\n\n` +
        generator.outdated,
    );
    failed = true;
  } else {
    console.log(`Generated ${generator.name} files are up to date.`);
  }
}

if (failed) process.exit(1);

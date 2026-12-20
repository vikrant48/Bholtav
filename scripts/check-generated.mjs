// Fails if the OpenAPI document or the generated API client on disk do not match the API code.
// Used by CI (where the checkout holds exactly the committed files) and by `pnpm check:generated`.
// Fix a failure with `pnpm api:generate`, then commit the result.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dirname, '..');
const GENERATED_DIRS = ['apps/api/openapi', 'packages/api-client/src/generated'];

/** Map of repo-relative path → SHA-256 of every file under the generated directories. */
function snapshot() {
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
  for (const dir of GENERATED_DIRS) walk(join(root, dir));
  return hashes;
}

const before = snapshot();
// --force: regenerate even if Turborepo has the outputs cached.
// A fixed command string (no user input), run through the shell so `pnpm` resolves on Windows too.
try {
  execSync('pnpm turbo run generate --filter=@bholtav/api-client --force', {
    cwd: root,
    stdio: 'inherit',
  });
} catch {
  console.error(
    '\nRegenerating the API client failed (see the output above). Usually the API itself does not ' +
      'build: fix that, then run `pnpm api:generate`.',
  );
  process.exit(1);
}
const after = snapshot();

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
    `\nThe generated API files were out of date:\n  ${changed.sort().join('\n  ')}\n\n` +
      'They have now been regenerated: review and commit them.',
  );
  process.exit(1);
}
console.log('Generated API files are up to date.');

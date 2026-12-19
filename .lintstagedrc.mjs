// Runs on staged files before every commit (via Husky).
// ESLint must run from inside each app/package (its rules resolve tsconfig paths, Next.js pages,
// etc. relative to the working directory), so staged files are grouped per workspace.
import path from 'node:path';

const toPosix = (file) => file.split(path.sep).join('/');
const quote = (file) => `"${toPosix(file)}"`;

/** Workspace directory (e.g. "apps/api") that owns a file, or "." for repo-level files. */
function workspaceOf(file) {
  const [scope, name, ...rest] = toPosix(path.relative(process.cwd(), file)).split('/');
  return (scope === 'apps' || scope === 'packages') && name && rest.length > 0
    ? `${scope}/${name}`
    : '.';
}

/** @param {string[]} files */
function eslintPerWorkspace(files) {
  const groups = new Map();
  for (const file of files) {
    const workspace = workspaceOf(file);
    groups.set(workspace, [...(groups.get(workspace) ?? []), file]);
  }
  return [...groups].map(
    ([workspace, workspaceFiles]) =>
      `pnpm --dir ${workspace} exec eslint --fix --no-warn-ignored ${workspaceFiles.map(quote).join(' ')}`,
  );
}

export default {
  '*.{ts,tsx,js,mjs,cjs}': (files) => [
    ...eslintPerWorkspace(files),
    `prettier --write ${files.map(quote).join(' ')}`,
  ],
  '*.{json,md,yml,yaml,css}': (files) => `prettier --write ${files.map(quote).join(' ')}`,
};

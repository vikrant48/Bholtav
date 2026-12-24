#!/usr/bin/env node
// Copies MapLibre's web worker into public/ so the site serves it at /maplibre-gl-worker.mjs.
// MapLibre computes the worker's address from its own file's URL, which the bundler changes, so
// the browser would ask for a file that does not exist ("Worker failed to load"). The maps call
// setWorkerUrl() with this path instead (src/lib/maplibre.ts). Runs before `dev` and `build`; the
// copy is not committed (.gitignore), so it always matches the installed maplibre-gl version.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const source = require.resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
const target = join(import.meta.dirname, '..', 'public', 'maplibre-gl-worker.mjs');

mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);

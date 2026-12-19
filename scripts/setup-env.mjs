#!/usr/bin/env node
// Creates a `.env` next to every `.env.example` in apps/* that does not have one yet.
// Existing `.env` files are never overwritten.
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const appsDir = join(import.meta.dirname, '..', 'apps');

for (const app of readdirSync(appsDir, { withFileTypes: true })) {
  if (!app.isDirectory()) continue;
  const example = join(appsDir, app.name, '.env.example');
  const target = join(appsDir, app.name, '.env');
  if (!existsSync(example)) continue;
  if (existsSync(target)) {
    console.warn(`skip    apps/${app.name}/.env (already exists)`);
    continue;
  }
  copyFileSync(example, target);
  console.warn(`created apps/${app.name}/.env`);
}

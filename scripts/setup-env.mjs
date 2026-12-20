#!/usr/bin/env node
// Creates a `.env` next to every `.env.example` in apps/* and packages/* that does not have one
// yet. Existing `.env` files are never overwritten.
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');

for (const group of ['apps', 'packages']) {
  for (const entry of readdirSync(join(root, group), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const example = join(root, group, entry.name, '.env.example');
    const target = join(root, group, entry.name, '.env');
    if (!existsSync(example)) continue;
    if (existsSync(target)) {
      console.warn(`skip    ${group}/${entry.name}/.env (already exists)`);
      continue;
    }
    copyFileSync(example, target);
    console.warn(`created ${group}/${entry.name}/.env`);
  }
}

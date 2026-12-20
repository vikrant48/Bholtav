// Writes the OpenAPI document to apps/api/openapi/openapi.json (or the path given as argument).
// Normally run through `pnpm api:generate` from the repo root, which also regenerates the API client
// (`pnpm --filter @bholtav/api openapi` writes only this document).
// Uses Nest's preview mode: modules are scanned but no providers are created, so this never
// connects to PostgreSQL, Redis or any other service.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { createApp } from '../app.factory.js';
import { loadEnv } from '../config/env.js';
import { createOpenApiDocument, serializeOpenApiDocument } from './openapi.js';

const outFile = resolve(process.argv[2] ?? 'openapi/openapi.json');

// Preview mode creates no providers, so nothing here is ever connected to or used to sign
// anything. These values only satisfy the env schema, keeping the export runnable without
// services or secrets.
const PREVIEW_ENV = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://openapi-export@localhost/never-connected',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: 'openapi-export-preview-only-never-used-for-signing',
  OTP_PEPPER: 'openapi-export-preview-only-never-used-for-hashing',
  MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/never-used',
};

const app = await createApp(loadEnv(PREVIEW_ENV), { preview: true });
const document = createOpenApiDocument(app);
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, serializeOpenApiDocument(document));
await app.close();

Logger.log(`OpenAPI document written to ${outFile}`, 'OpenAPI');

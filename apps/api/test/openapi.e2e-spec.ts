import { readFileSync } from 'node:fs';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { createApp } from '../src/app.factory.js';
import { loadEnv } from '../src/config/env.js';
import { createOpenApiDocument, serializeOpenApiDocument } from '../src/openapi/openapi.js';

describe('OpenAPI document', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(loadEnv({ NODE_ENV: 'test' }), { preview: true });
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches the committed openapi/openapi.json (run `pnpm api:generate` if this fails)', () => {
    const committed = readFileSync(new URL('../openapi/openapi.json', import.meta.url), 'utf8');
    expect(serializeOpenApiDocument(createOpenApiDocument(app))).toBe(committed);
  });

  it('documents the health response from the shared Zod schema', () => {
    const document = createOpenApiDocument(app);
    expect(document.components?.schemas).toHaveProperty('HealthResponse');
    expect(document.paths['/v1/health']?.get?.operationId).toBe('Health_getHealth');
  });
});

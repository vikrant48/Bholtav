import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { HealthResponse } from '@bholtav/shared-types';
import { createApp } from '../src/app.factory.js';
import { loadEnv } from '../src/config/env.js';

describe('API (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(loadEnv({ NODE_ENV: 'test', SWAGGER_ENABLED: 'true' }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /v1/health returns ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/health' });

    expect(response.statusCode).toBe(200);
    const body = response.json<HealthResponse>();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('api');
  });

  it('serves routes only under a version prefix', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(404);
  });

  it('publishes the OpenAPI document', async () => {
    const response = await app.inject({ method: 'GET', url: '/docs/openapi.json' });

    expect(response.statusCode).toBe(200);
    const document = response.json<{ paths: Record<string, unknown> }>();
    expect(Object.keys(document.paths)).toContain('/v1/health');
  });
});

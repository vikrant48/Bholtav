// Integration test: needs the Redis from docker-compose.yml (or REDIS_URL pointing at one).
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { HealthResponse } from '@bholtav/shared-types';
import { createApp } from '../src/app.factory.js';
import { loadEnv } from '../src/config/env.js';

describe('Worker (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApp(
      loadEnv({ NODE_ENV: 'test', REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379' }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health reports Redis as up', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    const body = response.json<HealthResponse>();
    expect(body.service).toBe('worker');
    expect(body.checks.redis?.status).toBe('up');
  });
});

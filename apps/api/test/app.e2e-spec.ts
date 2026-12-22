import type { AddressInfo } from 'node:net';
import { Body, Controller, Get, Post, Query, SerializeOptions } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { createApiClient, healthGetHealth } from '@bholtav/api-client';
import type { HealthResponse } from '@bholtav/shared-types';
import {
  indianMobileSchema,
  paginationQuerySchema,
  validationErrorResponseSchema,
} from '@bholtav/validation';
import type { Database } from '@bholtav/db';
import { z } from 'zod';
import { AppModule } from '../src/app.module.js';
import { Public } from '../src/auth/decorators.js';
import { createApp } from '../src/app.factory.js';
import { DATABASE } from '../src/database/database.module.js';
import { testEnv } from './support/test-env.js';

/**
 * Opens the first PostgreSQL connection of the app's pool, retrying until `deadlineMs`. When every
 * workspace's tests run at once, connecting can take longer than the pool's 5 s connect timeout,
 * which the health check rightly reports as "down"; this set-up step waits for the shared server
 * so that the health test checks the API, not the load on the test machine.
 */
async function connectDatabase(app: NestFastifyApplication, deadlineMs = 45_000): Promise<void> {
  const database = app.get<symbol, Database>(DATABASE, { strict: false });
  const giveUpAt = Date.now() + deadlineMs;
  for (;;) {
    try {
      await database.ping();
      return;
    } catch (error) {
      if (Date.now() >= giveUpAt) throw error;
    }
  }
}

describe('API (e2e)', () => {
  let app: NestFastifyApplication;
  let baseUrl: string;

  beforeAll(async () => {
    app = await createApp(testEnv({ SWAGGER_ENABLED: 'true' }));
    await app.listen(0, '127.0.0.1');
    await connectDatabase(app);
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(port)}`;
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
    expect(body.checks.database?.status).toBe('up');
    expect(body.checks.redis?.status).toBe('up');
    expect(body.checks.opensearch?.status).toBe('up');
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

  it('contract: the generated client can call the real API', async () => {
    const client = createApiClient({ baseUrl });

    const { data } = await healthGetHealth({ client, throwOnError: true });

    expect(data.status).toBe('ok');
    expect(data.service).toBe('api');
  });
});

describe('API without its database (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    // Nothing listens on port 1: every connection attempt is refused at once.
    app = await createApp(testEnv({ DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none' }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /v1/health answers 503 with the database marked down, without connection details', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/health' });

    expect(response.statusCode).toBe(503);
    const body = response.json<HealthResponse>();
    expect(body.status).toBe('degraded');
    expect(body.checks.database).toEqual({ status: 'down' });
    expect(response.body).not.toContain('nobody');
    expect(response.body).not.toContain('127.0.0.1');
  });
});

const echoSchema = z.looseObject({});
const signUpSchema = z.strictObject({ phone: indianMobileSchema });

/** Test-only controller to prove the global Zod validation pipe is wired up. */
@Public()
@Controller('pipe-probe')
@SerializeOptions({ schema: echoSchema })
class PipeProbeController {
  @Get()
  list(@Query({ schema: paginationQuerySchema }) query: z.output<typeof paginationQuerySchema>) {
    return query;
  }

  @Post()
  create(@Body({ schema: signUpSchema }) body: z.output<typeof signUpSchema>) {
    return body;
  }
}

const publicItemSchema = z.object({ title: z.string(), seller: z.object({ name: z.string() }) });

/** Test-only controller to prove the global response serializer strips undeclared fields. */
@Public()
@Controller('serializer-probe')
@SerializeOptions({ schema: publicItemSchema })
class SerializerProbeController {
  private readonly item = {
    title: 'Phone',
    hiddenMinimumPrice: 500_000,
    seller: { name: 'Asha', phone: '+919876543210' },
  };

  @Get('one')
  one() {
    return this.item;
  }

  @Get('many')
  many() {
    return [this.item, { ...this.item, title: 'Laptop' }];
  }

  @Get('invalid')
  invalid() {
    return { title: 42, seller: { name: 'Asha', phone: '+919876543210' } };
  }
}

describe('Global Zod validation pipe (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(testEnv())],
      controllers: [PipeProbeController, SerializerProbeController],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('parses valid query strings with the shared schema (defaults applied)', async () => {
    const response = await app.inject({ method: 'GET', url: '/pipe-probe?limit=5' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ limit: 5 });

    const defaults = await app.inject({ method: 'GET', url: '/pipe-probe' });
    expect(defaults.json()).toEqual({ limit: 20 });
  });

  it('rejects invalid input with a 400 that carries bare message keys', async () => {
    const response = await app.inject({ method: 'GET', url: '/pipe-probe?limit=1000' });

    expect(response.statusCode).toBe(400);
    expect(validationErrorResponseSchema.parse(response.json())).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: 'validation.invalid',
      issues: [{ path: ['limit'], message: 'validation.page_limit.out_of_range' }],
    });
  });

  it('validates and transforms request bodies with the shared schemas', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/pipe-probe',
      payload: { phone: '098765 43210' },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json()).toEqual({ phone: '+919876543210' });

    const bad = await app.inject({
      method: 'POST',
      url: '/pipe-probe',
      payload: { phone: '12345' },
    });
    expect(bad.statusCode).toBe(400);
    const body = validationErrorResponseSchema.parse(bad.json());
    expect(body.issues).toEqual([{ path: ['phone'], message: 'validation.phone.invalid' }]);
    expect(bad.body).not.toContain('12345');
  });

  it('answers wrong-shaped bodies and unknown keys with keys only, never echoing the request', async () => {
    for (const payload of ['"hello"', '[1]', JSON.stringify({ phone: '9876543210', '<x>': 1 })]) {
      const response = await app.inject({
        method: 'POST',
        url: '/pipe-probe',
        headers: { 'content-type': 'application/json' },
        payload,
      });
      expect(response.statusCode).toBe(400);
      const body = validationErrorResponseSchema.parse(response.json());
      expect(body.issues.map((issue) => issue.message)).toEqual(['validation.invalid']);
      expect(response.body).not.toContain('<x>');
      expect(response.body).not.toContain('hello');
    }
  });
});

describe('Global response serializer (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(testEnv())],
      controllers: [SerializerProbeController],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // The 500 test logs the serialization error on purpose; keep the test output clean.
    app.useLogger(false);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('strips fields the response schema does not declare, at every depth', async () => {
    const response = await app.inject({ method: 'GET', url: '/serializer-probe/one' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ title: 'Phone', seller: { name: 'Asha' } });
  });

  it('strips each item of an array response', async () => {
    const response = await app.inject({ method: 'GET', url: '/serializer-probe/many' });

    expect(response.json()).toEqual([
      { title: 'Phone', seller: { name: 'Asha' } },
      { title: 'Laptop', seller: { name: 'Asha' } },
    ]);
  });

  it('fails with a generic 500 when a response does not match its schema, without leaking it', async () => {
    const response = await app.inject({ method: 'GET', url: '/serializer-probe/invalid' });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('+919876543210');
    expect(response.body).not.toContain('Asha');
  });
});

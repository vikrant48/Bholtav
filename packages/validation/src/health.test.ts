import type { DependencyCheck, HealthResponse } from '@bholtav/shared-types';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import { type dependencyCheckSchema, healthResponseSchema } from './health.js';

const healthy: HealthResponse = {
  status: 'ok',
  service: 'api',
  version: '0.0.0',
  uptimeSeconds: 12,
  timestamp: '2026-12-20T10:00:00.000Z',
  checks: { postgres: { status: 'up', latencyMs: 3 }, redis: { status: 'down' } },
};

describe('healthResponseSchema', () => {
  it('has exactly the HealthResponse type from shared-types', () => {
    expectTypeOf<z.output<typeof healthResponseSchema>>().toEqualTypeOf<HealthResponse>();
    expectTypeOf<HealthResponse>().toExtend<z.output<typeof healthResponseSchema>>();
    expectTypeOf<z.output<typeof healthResponseSchema>>().toExtend<HealthResponse>();
    expectTypeOf<z.output<typeof dependencyCheckSchema>>().toEqualTypeOf<DependencyCheck>();
  });

  it('accepts a valid response', () => {
    expect(healthResponseSchema.parse(healthy)).toEqual(healthy);
    expect(
      healthResponseSchema.parse({ ...healthy, status: 'degraded', service: 'worker', checks: {} }),
    ).toBeTruthy();
  });

  it.each([
    ['unknown status', { status: 'down' }],
    ['unknown service', { service: 'web' }],
    ['negative uptime', { uptimeSeconds: -1 }],
    ['fractional uptime', { uptimeSeconds: 1.5 }],
    ['timestamp that is not ISO', { timestamp: 'Sun, 20 Dec 2026 10:00:00 GMT' }],
    ['timestamp with offset', { timestamp: '2026-12-20T15:30:00+05:30' }],
    ['bad check status', { checks: { redis: { status: 'ok' } } }],
    ['negative latency', { checks: { redis: { status: 'up', latencyMs: -1 } } }],
    ['missing version', { version: undefined }],
  ])('rejects a response with %s', (_name, override) => {
    expect(healthResponseSchema.safeParse({ ...healthy, ...override }).success).toBe(false);
  });

  it('converts to OpenAPI 3.0 for Nest Swagger', () => {
    const schema = healthResponseSchema['~standard'].jsonSchema.output({ target: 'openapi-3.0' });
    expect(schema).toMatchObject({
      $ref: '#/definitions/HealthResponse',
      definitions: {
        HealthResponse: {
          type: 'object',
          required: ['status', 'service', 'version', 'uptimeSeconds', 'timestamp', 'checks'],
          properties: {
            status: { type: 'string', enum: ['ok', 'degraded'] },
            service: { type: 'string', enum: ['api', 'realtime', 'worker'] },
            version: { type: 'string' },
            uptimeSeconds: { type: 'integer', minimum: 0 },
            timestamp: { type: 'string', format: 'date-time' },
            checks: {
              type: 'object',
              additionalProperties: { $ref: '#/definitions/DependencyCheck' },
            },
          },
        },
        DependencyCheck: {
          type: 'object',
          required: ['status'],
          properties: {
            status: { type: 'string', enum: ['up', 'down'] },
            latencyMs: { type: 'integer' },
          },
        },
      },
    });
  });
});

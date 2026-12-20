import { z } from 'zod';

/** Result of checking one dependency (e.g. Redis); mirrors `DependencyCheck` in shared-types. */
export const dependencyCheckSchema = z
  .object({
    status: z.enum(['up', 'down']),
    latencyMs: z.number().int().nonnegative().optional(),
  })
  .meta({ id: 'DependencyCheck' });

/**
 * Body of every backend service's health endpoint; mirrors `HealthResponse` in shared-types (a
 * type test keeps them identical). Used by the API to document the endpoint and by monitors and
 * tests to check responses.
 */
export const healthResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    service: z.enum(['api', 'realtime', 'worker']),
    version: z.string(),
    uptimeSeconds: z.number().int().nonnegative(),
    timestamp: z.iso.datetime(),
    checks: z.record(z.string(), dependencyCheckSchema),
  })
  .meta({ id: 'HealthResponse' });

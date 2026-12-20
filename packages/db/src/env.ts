import { z } from 'zod';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

/**
 * Database settings every backend service reads from its environment. Merge into a service's
 * env schema with `.extend(databaseEnvShape)`.
 */
export const databaseEnvShape = {
  /** Primary (read-write) database. */
  DATABASE_URL: postgresUrl,
  /** Read replica. Optional: without it, reads use the primary. */
  DATABASE_READ_URL: postgresUrl.optional(),
  /** Connections per pool, per process. Keep (processes × pool size) below the server limit. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_READ_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  /** Server-side limit for one statement; protects the pool from runaway queries. */
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(600_000).default(10_000),
};

export const databaseEnvSchema = z.object(databaseEnvShape);
export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;

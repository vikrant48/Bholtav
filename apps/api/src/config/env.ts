import { existsSync } from 'node:fs';
import { databaseEnvShape } from '@bholtav/db';
import { z } from 'zod';

const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  SWAGGER_ENABLED: booleanFromString.default(false),
  ...databaseEnvShape,
});

export type Env = z.infer<typeof envSchema>;

/** Injection token for the validated environment. */
export const ENV = Symbol('ENV');

/**
 * Loads `.env` (local development only – real deployments inject variables) and validates
 * the environment. Fails fast with a readable message if anything is missing or invalid.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env, envFile = '.env'): Env {
  if (source === process.env && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

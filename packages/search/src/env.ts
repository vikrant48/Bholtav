import { z } from 'zod';

/**
 * Environment variables of the search cluster, shared by every service that uses it (the worker
 * writes the index, the API reads it). Spread into a service's own env schema.
 */
export const searchEnvShape = {
  /** OpenSearch endpoint (docker-compose locally; AWS OpenSearch Service in production). */
  OPENSEARCH_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:9200'),
  /** Basic-auth user and password; both or neither. Unset locally (security plugin disabled). */
  OPENSEARCH_USERNAME: z.string().min(1).optional(),
  OPENSEARCH_PASSWORD: z.string().min(1).optional(),
  /** Prefix of every index and alias name (tests use their own, so they never touch real data). */
  OPENSEARCH_INDEX_PREFIX: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
    .default('bholtav'),
} as const;

export const searchEnvSchema = z.object(searchEnvShape).superRefine((env, ctx) => {
  if ((env.OPENSEARCH_USERNAME === undefined) !== (env.OPENSEARCH_PASSWORD === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['OPENSEARCH_USERNAME'],
      message: 'Set both OPENSEARCH_USERNAME and OPENSEARCH_PASSWORD, or neither',
    });
  }
});
export type SearchEnv = z.infer<typeof searchEnvSchema>;

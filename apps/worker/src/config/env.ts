import { existsSync } from 'node:fs';
import { databaseEnvShape, storageEnvShape } from '@bholtav/db';
import { searchEnvShape } from '@bholtav/search';
import { DEFAULT_LISTING_ACTIVE_DAYS } from '@bholtav/validation';
import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4002),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /**
     * Prefix of the non-BullMQ keys this worker shares with the API (listing cache, view counts).
     * Must be the API's REDIS_KEY_PREFIX.
     */
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]{1,32}:$/)
      .default('bholtav:'),
    /** Namespace of every BullMQ key in Redis (tests use their own, so they never touch real jobs). */
    QUEUE_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]{1,32}$/)
      .default('bholtav'),
    /** How often the outbox relay looks for unpublished events. */
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(60_000).default(1_000),
    /** Events claimed per relay transaction. */
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(1_000).default(100),
    /** Failed hand-offs to Redis before an event is marked failed (needs a person to look). */
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(10),
    /** Images processed at the same time by this process (sharp uses several threads per image). */
    MEDIA_IMAGE_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    /**
     * Days a listing stays active after it is approved (brief §8: a config value; the API uses the
     * same variable for renewals). TODO(Step 20): move to the admin-editable settings.
     */
    LISTING_ACTIVE_DAYS: z.coerce
      .number()
      .int()
      .min(1)
      .max(365)
      .default(DEFAULT_LISTING_ACTIVE_DAYS),
    /** Mux API token: deletes rejected or removed videos. Unset: no video uploads exist. */
    MUX_TOKEN_ID: z.string().min(1).optional(),
    MUX_TOKEN_SECRET: z.string().min(1).optional(),
    /** Listing documents written per bulk request when reindexing. */
    SEARCH_REINDEX_BATCH_SIZE: z.coerce.number().int().min(10).max(5_000).default(500),
    /** Replicas of a new listings index (0 on a single local node; at least 1 in production). */
    OPENSEARCH_REPLICAS: z.coerce.number().int().min(0).max(5).default(0),
    /**
     * Saved-search alerts: new matches are collected as soon as a listing is published, and each
     * saved search alerts its owner at most once per this many minutes (user decision, Step 13:
     * batched hourly). TODO(Step 20): move to the admin-editable settings.
     */
    SAVED_SEARCH_ALERT_WINDOW_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(60),
    /** Price-drop alerts: at most one per saved listing in this many hours. */
    PRICE_DROP_ALERT_MIN_INTERVAL_HOURS: z.coerce
      .number()
      .int()
      .min(0)
      .max(30 * 24)
      .default(24),
    /** Favourites handled per price-drop transaction. */
    PRICE_DROP_ALERT_BATCH_SIZE: z.coerce.number().int().min(10).max(5_000).default(1_000),
    /** Days saved-search matches are kept after they were alerted about (daily clean-up). */
    SAVED_SEARCH_MATCH_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** Rows deleted per statement by the daily clean-up (short transactions, no long locks). */
    CLEANUP_BATCH_SIZE: z.coerce.number().int().min(100).max(50_000).default(5_000),
    ...databaseEnvShape,
    ...storageEnvShape,
    ...searchEnvShape,
  })
  .superRefine((env, ctx) => {
    if ((env.S3_ACCESS_KEY_ID === undefined) !== (env.S3_SECRET_ACCESS_KEY === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message: 'Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither',
      });
    }
    if ((env.MUX_TOKEN_ID === undefined) !== (env.MUX_TOKEN_SECRET === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MUX_TOKEN_ID'],
        message: 'Set both MUX_TOKEN_ID and MUX_TOKEN_SECRET, or neither',
      });
    }
    if ((env.OPENSEARCH_USERNAME === undefined) !== (env.OPENSEARCH_PASSWORD === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENSEARCH_USERNAME'],
        message: 'Set both OPENSEARCH_USERNAME and OPENSEARCH_PASSWORD, or neither',
      });
    }
    if (env.NODE_ENV === 'production' && env.S3_SECRET_ACCESS_KEY?.includes('local_only')) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_SECRET_ACCESS_KEY'],
        message: 'The local MinIO credentials cannot be used in production',
      });
    }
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

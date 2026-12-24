import { existsSync } from 'node:fs';
import { databaseEnvShape, storageEnvShape } from '@bholtav/db';
import { assertTestModeKey, razorpayEnvShape, refineRazorpayEnv } from '@bholtav/payments';
import { searchEnvShape } from '@bholtav/search';
import { NOTIFICATION_RETENTION_DAYS } from '@bholtav/validation';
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
    /** Mux API token: deletes rejected or removed videos. Unset: no video uploads exist. */
    MUX_TOKEN_ID: z.string().min(1).optional(),
    MUX_TOKEN_SECRET: z.string().min(1).optional(),
    /** Listing documents written per bulk request when reindexing. */
    SEARCH_REINDEX_BATCH_SIZE: z.coerce.number().int().min(10).max(5_000).default(500),
    /** Replicas of a new listings index (0 on a single local node; at least 1 in production). */
    OPENSEARCH_REPLICAS: z.coerce.number().int().min(0).max(5).default(0),
    /*
     * The listing and alert timings (listing active days, saved-search alert window, price-drop
     * alert interval) were environment variables until Step 20; they are now admin-editable in
     * `marketplace_settings` (MarketplaceSettingsService.timings()).
     */
    /** Favourites handled per price-drop transaction. */
    PRICE_DROP_ALERT_BATCH_SIZE: z.coerce.number().int().min(10).max(5_000).default(1_000),
    /** Days saved-search matches are kept after they were alerted about (daily clean-up). */
    SAVED_SEARCH_MATCH_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** Rows deleted per statement by the daily clean-up (short transactions, no long locks). */
    CLEANUP_BATCH_SIZE: z.coerce.number().int().min(100).max(50_000).default(5_000),
    /**
     * Conversations that get a system message ("This item has been sold.") per transaction
     * (Step 14). A listing's chats are handled in batches of this size.
     */
    CHAT_SYSTEM_MESSAGE_BATCH_SIZE: z.coerce.number().int().min(10).max(5_000).default(500),
    /**
     * Bargaining (Step 15): due offers / reservations read per batch by the expiry sweeps, and
     * open negotiations closed per transaction when a listing is sold or removed. The bargaining
     * rules themselves (expiry hours, …) are in the database (`marketplace_settings`).
     */
    OFFER_EXPIRY_BATCH_SIZE: z.coerce.number().int().min(1).max(5_000).default(100),
    /**
     * Push notifications (Step 16, Expo). Access token of the Expo project when "enhanced push
     * security" is on (a secret: never logged). Unset: pushes are sent without it.
     */
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    /**
     * Most pushes per user per hour (fixed window). Deals (`offer.accepted`) and order updates are
     * always sent. Pushes over the cap are dropped; the notification center keeps every row.
     */
    PUSH_MAX_PER_USER_PER_HOUR: z.coerce.number().int().min(1).max(1_000).default(20),
    /**
     * Chat pushes are batched per recipient and conversation: the first message waits this many
     * seconds, messages arriving meanwhile go into the same push ("3 new messages").
     */
    CHAT_PUSH_DELAY_SECONDS: z.coerce.number().int().min(0).max(600).default(15),
    /** Expo push receipts are checked this many minutes after sending (dead tokens are removed). */
    PUSH_RECEIPT_DELAY_MINUTES: z.coerce
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .default(15),
    /**
     * A user is online (chat pushes skipped) while one of their sockets sent a heartbeat in the last
     * this many seconds. Must match the realtime service's PRESENCE_STALE_SECONDS.
     */
    PRESENCE_STALE_SECONDS: z.coerce.number().int().min(10).max(3_600).default(75),
    /**
     * Days notification center rows are kept: monthly partitions of `notifications` entirely older
     * than this are dropped by the daily partition job. The API lists the last
     * NOTIFICATION_RETENTION_DAYS (90) days, so keep at least that.
     */
    NOTIFICATION_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .min(NOTIFICATION_RETENTION_DAYS)
      .max(3_650)
      .default(NOTIFICATION_RETENTION_DAYS),
    /**
     * Orders (Step 17): due orders read per batch by each timer of the `order-timers` job. The
     * deadlines themselves are in the database (`marketplace_settings`).
     */
    ORDER_TIMER_BATCH_SIZE: z.coerce.number().int().min(1).max(5_000).default(100),
    /**
     * Reviews + Trust Score (Step 18): rows per batch of the hourly `review-reveal` job and of the
     * nightly `trust-score-refresh` job. The review window itself is in `marketplace_settings`.
     */
    TRUST_BATCH_SIZE: z.coerce.number().int().min(1).max(5_000).default(500),
    /**
     * A Trust Score is recomputed this many seconds after the change that asked for it; requests
     * for the same user meanwhile collapse into one job.
     */
    TRUST_SCORE_DELAY_SECONDS: z.coerce.number().int().min(0).max(3_600).default(30),
    /**
     * Moderation (Step 19): the NSFW check of listing photos. `rekognition`: AWS Rekognition
     * DetectModerationLabels (credentials from the default AWS chain: task role in ECS, never in
     * code). `none`: the check is skipped and logged (photos marked `skipped`). Allowed in
     * production too while the free single-server setup has no AWS account (Step 21, user
     * decision); the worker then logs a warning at start.
     */
    IMAGE_MODERATION_PROVIDER: z.enum(['rekognition', 'none']).default('none'),
    /** AWS region of Rekognition (Mumbai by default, brief §3). */
    AWS_REKOGNITION_REGION: z
      .string()
      .regex(/^[a-z]{2}(-[a-z]+)+-\d$/)
      .default('ap-south-1'),
    ...databaseEnvShape,
    ...storageEnvShape,
    ...searchEnvShape,
    /**
     * Razorpay (Step 17): escrow release and refunds of the order timers. Optional: without keys
     * Secure Pay is unavailable. Only test-mode keys (rzp_test_) outside production.
     */
    ...razorpayEnvShape,
  })
  .superRefine((env, ctx) => {
    refineRazorpayEnv(env, ctx);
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
/** `KEY=` (an empty value, as docker compose passes an unset optional setting) means "not set". */
function withoutEmptyValues(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env, envFile = '.env'): Env {
  if (source === process.env && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const result = envSchema.safeParse(withoutEmptyValues(source));
  if (!result.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  }
  // A live Razorpay key outside production could move real money.
  assertTestModeKey(result.data.RAZORPAY_KEY_ID, result.data.NODE_ENV);
  return result.data;
}

import { existsSync } from 'node:fs';
import { databaseEnvShape, storageEnvShape } from '@bholtav/db';
import { assertTestModeKey, razorpayEnvShape, refineRazorpayEnv } from '@bholtav/payments';
import { searchEnvShape } from '@bholtav/search';
import { z } from 'zod';

const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

/** Comma-separated list (blank entries dropped), e.g. several OAuth client IDs. */
const commaList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

/** Values that appear in `.env.example`: fine locally, never acceptable in production. */
const LOCAL_ONLY_MARKER = 'local_only';

/** A base64 (or base64url) string of exactly 32 bytes. */
function isAesKey(value: string): boolean {
  return /^[A-Za-z0-9+/_-]{43}=?$/.test(value) && Buffer.from(value, 'base64').length === 32;
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    SWAGGER_ENABLED: booleanFromString.default(false),
    /**
     * Proxies whose X-Forwarded-For is believed (Fastify trustProxy: addresses, CIDRs or the names
     * loopback / linklocal / uniquelocal). The default trusts private networks only: in production
     * the API is reachable only through the reverse proxy and the website container, both on the
     * private Docker network, and the reverse proxy replaces any X-Forwarded-For a client sends.
     */
    TRUSTED_PROXIES: z
      .string()
      .default('loopback,linklocal,uniquelocal')
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim())
          .filter((item) => item.length > 0),
      ),
    ...databaseEnvShape,

    /** Redis: rate limits, OTP challenges, revoked sessions, chat broadcasts (Step 14). */
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /**
     * Prefix of every Redis key the API writes (tests use their own). Chat events are published on
     * `socketIoRedisKey(prefix)`: the realtime service must use the same prefix.
     */
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]{1,32}:$/)
      .default('bholtav:'),

    /** HS256 key for access tokens (at least 32 characters of randomness). */
    JWT_ACCESS_SECRET: z.string().min(32),
    /** The previous key during a key rotation: tokens it signed stay valid until they expire. */
    JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32).optional(),
    /** Access token lifetime; the brief fixes it at 15 minutes at most. */
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(900),
    /** Refresh token lifetime (each refresh issues a new token with a new lifetime). */
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    /** HMAC key for OTP codes and phone numbers stored in Redis. */
    OTP_PEPPER: z.string().min(32),
    /**
     * `console` logs codes instead of sending SMS: local development and tests only. `none`: phone
     * sign-in is switched off (code requests answer 503 `auth.sms_unavailable`); the apps hide it
     * with their own PHONE_SIGN_IN setting. Used until MSG91 (and DLT registration) is set up.
     */
    SMS_PROVIDER: z.enum(['msg91', 'console', 'none']).default('console'),
    MSG91_AUTH_KEY: z.string().min(1).optional(),
    /** MSG91 Flow template that contains the OTP variable. */
    MSG91_OTP_TEMPLATE_ID: z.string().min(1).optional(),
    /** Name of the OTP variable in that template (`##otp##` → `otp`). */
    MSG91_OTP_VARIABLE: z.string().min(1).default('otp'),

    /**
     * Emails (password reset, brief 8.28): `resend` sends them through Resend; `console` logs them
     * instead (local development and tests only); `none`: no emails, so "Forgot password?" answers
     * 503 `auth.email_unavailable`.
     */
    EMAIL_PROVIDER: z.enum(['resend', 'console', 'none']).default('console'),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** Sender address of every email; its domain must be verified at the email provider. */
    EMAIL_FROM_ADDRESS: z.email().optional(),
    /** The website's public address: links in emails (password reset) point to it. */
    SITE_URL: z
      .url({ protocol: /^https?$/ })
      .default('http://localhost:3000')
      .transform((value) => value.replace(/\/+$/, '')),

    /** OAuth client IDs (web, Android, iOS) whose Google ID tokens are accepted. */
    GOOGLE_CLIENT_IDS: commaList,
    /** Bundle ID / Services ID whose Apple identity tokens are accepted. */
    APPLE_CLIENT_IDS: commaList,

    /** Media bucket (S3; MinIO locally) and the public base URL of processed images. */
    ...storageEnvShape,
    /** Mux API access token (Settings → Access Tokens). Unset: video uploads answer 503. */
    MUX_TOKEN_ID: z.string().min(1).optional(),
    MUX_TOKEN_SECRET: z.string().min(1).optional(),
    /** Signing secret of the Mux webhook endpoint (POST /v1/webhooks/mux). */
    MUX_WEBHOOK_SECRET: z.string().min(1).optional(),
    /** Origin allowed to upload to Mux from a browser (the website). */
    MUX_CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),

    /**
     * AES-256-GCM key of the admin panel's authenticator secrets (Step 20): 32 random bytes,
     * base64. Required in production; without it (locally) admin sign-in answers 503.
     * Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
     */
    ADMIN_MFA_ENCRYPTION_KEY: z
      .string()
      .refine((value) => isAesKey(value), {
        error: 'ADMIN_MFA_ENCRYPTION_KEY must be 32 bytes, base64-encoded',
      })
      .optional(),

    /**
     * Razorpay (Secure Pay, Step 17): key ID + key secret (both or neither), the webhook secret of
     * POST /v1/webhooks/razorpay, and the API base URL. Unset keys: Secure Pay is unavailable
     * (`securePayAvailable: false`, its endpoints answer 503 `payments.unavailable`). Outside
     * production only test-mode keys (`rzp_test_…`) are accepted.
     */
    ...razorpayEnvShape,
    /** Lifetime of a checkout link (`POST /v1/orders/{id}/checkout-session`). */
    CHECKOUT_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),

    /** OpenSearch (listing search and the home feed, Step 11). */
    ...searchEnvShape,
    /** Longest wait for OpenSearch before a search answers 503 `search.unavailable`. */
    SEARCH_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(2_000),
    /** How long popular search results and home feeds stay cached in Redis (0 = no cache). */
    SEARCH_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(3_600).default(60),
    /** A search is cached once asked this many times within 5 minutes (1 = always). */
    SEARCH_CACHE_MIN_HITS: z.coerce.number().int().min(1).max(100).default(2),
  })
  .superRefine((env, ctx) => {
    if (env.SMS_PROVIDER === 'msg91' && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_AUTH_KEY'],
        message: 'MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required when SMS_PROVIDER=msg91',
      });
    }
    if (
      env.EMAIL_PROVIDER === 'resend' &&
      (env.RESEND_API_KEY === undefined || env.EMAIL_FROM_ADDRESS === undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'RESEND_API_KEY and EMAIL_FROM_ADDRESS are required when EMAIL_PROVIDER=resend',
      });
    }
    if ((env.S3_ACCESS_KEY_ID === undefined) !== (env.S3_SECRET_ACCESS_KEY === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message: 'Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither',
      });
    }
    const mux = [env.MUX_TOKEN_ID, env.MUX_TOKEN_SECRET, env.MUX_WEBHOOK_SECRET];
    if (mux.some((value) => value !== undefined) && mux.some((value) => value === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MUX_TOKEN_ID'],
        message: 'Set MUX_TOKEN_ID, MUX_TOKEN_SECRET and MUX_WEBHOOK_SECRET together, or none',
      });
    }
    refineRazorpayEnv(env, ctx);
    try {
      assertTestModeKey(env.RAZORPAY_KEY_ID, env.NODE_ENV);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        path: ['RAZORPAY_KEY_ID'],
        message: error instanceof Error ? error.message : 'Live Razorpay key refused',
      });
    }
    if ((env.OPENSEARCH_USERNAME === undefined) !== (env.OPENSEARCH_PASSWORD === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['OPENSEARCH_USERNAME'],
        message: 'Set both OPENSEARCH_USERNAME and OPENSEARCH_PASSWORD, or neither',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.ADMIN_MFA_ENCRYPTION_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ADMIN_MFA_ENCRYPTION_KEY'],
        message: 'ADMIN_MFA_ENCRYPTION_KEY is required in production',
      });
    } else if (
      Buffer.from(env.ADMIN_MFA_ENCRYPTION_KEY, 'base64')
        .toString('latin1')
        .includes(LOCAL_ONLY_MARKER)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['ADMIN_MFA_ENCRYPTION_KEY'],
        message: 'ADMIN_MFA_ENCRYPTION_KEY is the local development value; set a real key',
      });
    }
    if (env.SMS_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'The console SMS provider cannot be used in production',
      });
    }
    if (env.EMAIL_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'The console email provider cannot be used in production',
      });
    }
    if (!env.SITE_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['SITE_URL'],
        message: 'SITE_URL must be an https:// address in production',
      });
    }
    for (const key of [
      'JWT_ACCESS_SECRET',
      'JWT_ACCESS_SECRET_PREVIOUS',
      'OTP_PEPPER',
      'S3_SECRET_ACCESS_KEY',
    ] as const) {
      if (env[key]?.includes(LOCAL_ONLY_MARKER)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is the local development value; set a real secret`,
        });
      }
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
  return result.data;
}

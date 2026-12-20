import { existsSync } from 'node:fs';
import { databaseEnvShape } from '@bholtav/db';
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

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    SWAGGER_ENABLED: booleanFromString.default(false),
    ...databaseEnvShape,

    /** Redis: rate limits, OTP challenges, revoked sessions. */
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /** Prefix of every Redis key the API writes (tests use their own). */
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
    /** `console` logs codes instead of sending SMS: local development and tests only. */
    SMS_PROVIDER: z.enum(['msg91', 'console']).default('console'),
    MSG91_AUTH_KEY: z.string().min(1).optional(),
    /** MSG91 Flow template that contains the OTP variable. */
    MSG91_OTP_TEMPLATE_ID: z.string().min(1).optional(),
    /** Name of the OTP variable in that template (`##otp##` → `otp`). */
    MSG91_OTP_VARIABLE: z.string().min(1).default('otp'),

    /** OAuth client IDs (web, Android, iOS) whose Google ID tokens are accepted. */
    GOOGLE_CLIENT_IDS: commaList,
    /** Bundle ID / Services ID whose Apple identity tokens are accepted. */
    APPLE_CLIENT_IDS: commaList,
  })
  .superRefine((env, ctx) => {
    if (env.SMS_PROVIDER === 'msg91' && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_AUTH_KEY'],
        message: 'MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID are required when SMS_PROVIDER=msg91',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    if (env.SMS_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'The console SMS provider cannot be used in production',
      });
    }
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_ACCESS_SECRET_PREVIOUS', 'OTP_PEPPER'] as const) {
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

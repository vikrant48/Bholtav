import { existsSync } from 'node:fs';
import { databaseEnvShape } from '@bholtav/db';
import { z } from 'zod';

/** Values that appear in `.env.example`: fine locally, never acceptable in production. */
const LOCAL_ONLY_MARKER = 'local_only';

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4001),
    /** Redis: Socket.IO adapter, signed-out sessions (shared with the API), caches, rate limits. */
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    /**
     * Prefix of the Redis keys shared with the API (signed-out sessions) and of the Socket.IO
     * channels (`<prefix>socket.io`, the same for the API and worker emitters). Must be the API's
     * REDIS_KEY_PREFIX.
     */
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]{1,32}:$/)
      .default('bholtav:'),
    /** Browser origins allowed to open a socket (website, admin). The apps send no origin. */
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      )
      .pipe(z.array(z.url())),
    /** The API's access-token key: sockets authenticate with the same access tokens. */
    JWT_ACCESS_SECRET: z.string().min(32),
    /** The previous key during a key rotation (as in the API). */
    JWT_ACCESS_SECRET_PREVIOUS: z.string().min(32).optional(),
    /** How long a conversation's two members are cached in Redis (typing events check them). */
    CHAT_MEMBERS_CACHE_SECONDS: z.coerce.number().int().min(10).max(3_600).default(300),
    /** Typing events accepted per user per second (more are refused with `rate_limit.exceeded`). */
    TYPING_EVENTS_PER_SECOND: z.coerce.number().int().min(1).max(20).default(2),
    /**
     * Presence (Step 16): open sockets refresh their entry in Redis this often; the worker counts a
     * user online while an entry is newer than PRESENCE_STALE_SECONDS (same value in the worker).
     */
    PRESENCE_HEARTBEAT_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    PRESENCE_STALE_SECONDS: z.coerce.number().int().min(10).max(3_600).default(75),
    /** PostgreSQL, read-only use (conversation members); the replica when one is configured. */
    ...databaseEnvShape,
  })
  .superRefine((env, ctx) => {
    if (env.PRESENCE_STALE_SECONDS <= env.PRESENCE_HEARTBEAT_SECONDS) {
      ctx.addIssue({
        code: 'custom',
        path: ['PRESENCE_STALE_SECONDS'],
        message: 'PRESENCE_STALE_SECONDS must be longer than PRESENCE_HEARTBEAT_SECONDS',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_ACCESS_SECRET_PREVIOUS'] as const) {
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

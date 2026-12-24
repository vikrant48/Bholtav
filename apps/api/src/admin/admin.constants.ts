import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/**
 * Rate limits of the admin sign-in (brief §5). Few people use the admin panel, so the limits are
 * tight; per-email and per-user limits stop guessing from many addresses.
 */
export const ADMIN_AUTH_LIMITS = {
  loginPerIp: { limit: 30, windowSeconds: 15 * 60 },
  loginPerEmail: { limit: 10, windowSeconds: 15 * 60 },
  mfaPerIp: { limit: 60, windowSeconds: 15 * 60 },
  mfaPerUser: { limit: 10, windowSeconds: 15 * 60 },
  refreshPerIp: { limit: 300, windowSeconds: 15 * 60 },
} as const satisfies Record<string, RateLimitRule>;

/** Admin writes per staff member (a safety net against a runaway script, not a quota). */
export const ADMIN_WRITE_LIMIT = {
  limit: 600,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** The dashboard numbers are cached this long (Redis, shared by every API instance). */
export const ADMIN_STATS_CACHE_TTL_SECONDS = 300;

/** Admin answers are personal and live: never stored by any cache. */
export const NO_STORE = 'private, no-store';

/** Newest audit entries shown on a user's admin page. */
export const USER_RECENT_AUDIT_ENTRIES = 20;

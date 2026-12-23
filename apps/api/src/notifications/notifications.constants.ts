import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Unread counts stop here (the clients show "99+" long before). Keeps the count cheap. */
export const MAX_UNREAD_COUNT = 1000;

/** Marking alerts read, per user (brief §5: rate limits on writes). */
export const NOTIFICATION_WRITE_LIMIT = {
  limit: 600,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Registering or removing the device's push token, per user (Step 16). */
export const PUSH_TOKEN_WRITE_LIMIT = {
  limit: 20,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Changing notification settings, per user (Step 16). */
export const NOTIFICATION_SETTINGS_WRITE_LIMIT = {
  limit: 60,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

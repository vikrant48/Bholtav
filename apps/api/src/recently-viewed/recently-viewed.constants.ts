import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/**
 * Recording views and clearing the list, per user (brief §5: rate limits on writes). The clients
 * record a view once per opened product page.
 */
export const RECENTLY_VIEWED_WRITE_LIMIT = {
  limit: 1200,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

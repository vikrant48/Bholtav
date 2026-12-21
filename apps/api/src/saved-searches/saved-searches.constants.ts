import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Creating, changing and deleting saved searches, per user (brief §5: rate limits on writes). */
export const SAVED_SEARCH_WRITE_LIMIT = {
  limit: 120,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** "Opened" marks, per user (sent each time a saved search is opened). */
export const SAVED_SEARCH_SEEN_LIMIT = {
  limit: 600,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Saving and removing favourites, per user (brief §5: rate limits on writes). */
export const FAVORITE_WRITE_LIMIT = {
  limit: 600,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Listing statuses in which a listing can be saved (buyers can open it and it is not sold). */
export const SAVABLE_STATUSES = ['active', 'reserved'] as const;

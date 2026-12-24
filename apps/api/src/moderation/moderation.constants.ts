import { MAX_REPORTS_PER_DAY } from '@bholtav/validation';
import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Reports one user may send per day (brief §5: rate limits). */
export const REPORT_CREATE_LIMIT = {
  limit: MAX_REPORTS_PER_DAY,
  windowSeconds: 24 * 3600,
} as const satisfies RateLimitRule;

/** Blocking and unblocking, per user. */
export const BLOCK_WRITE_LIMIT = {
  limit: 60,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Moderator actions, per moderator (a safety net against a runaway script, not a quota). */
export const MODERATOR_ACTION_LIMIT = {
  limit: 600,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Redis key of the cached moderation settings (bump the version when the shape changes). */
export const MODERATION_SETTINGS_CACHE_KEY = 'moderation-settings:v1';
/** Services see a settings change (admin panel, Step 20) within this time. */
export const MODERATION_SETTINGS_CACHE_TTL_SECONDS = 60;

/** Redis key prefix of a user's block set (both directions). */
export const BLOCK_SET_CACHE_PREFIX = 'user-blocks:v1:';
/** A block set is re-read from the database at least this often (changes invalidate it). */
export const BLOCK_SET_CACHE_TTL_SECONDS = 600;

/** Upheld reports count against a user's Trust Score for this many days (moderator view). */
export const UPHELD_REPORTS_WINDOW_DAYS = 180;

/** Most reports shown in one moderation case. */
export const MAX_CASE_REPORTS = 100;

/** Moderation responses are personal: never stored by any cache. */
export const NO_STORE = 'private, no-store';

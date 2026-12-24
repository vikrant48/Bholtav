import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Submitting reviews, per user (one per completed order, so a low limit is plenty). */
export const REVIEW_CREATE_LIMIT = {
  limit: 30,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Public profile and review list reads, per IP. */
export const PUBLIC_PROFILE_READ_LIMIT = {
  name: 'users.public_read',
  limit: 300,
  windowSeconds: 60,
} as const;

/** Idempotency scope of `POST /v1/orders/{id}/review` (brief §4). */
export const REVIEW_IDEMPOTENCY_SCOPE = 'reviews.create';

/** How long the review endpoint's idempotency key is kept. */
export const REVIEW_KEY_TTL_SECONDS = 24 * 3600;

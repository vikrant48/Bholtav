import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Starting negotiations (first offers), per user (brief §5: rate limits on offers). */
export const OFFER_START_LIMIT = {
  limit: 10,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Accept, counter, decline, withdraw and cancelling a reservation, per user. */
export const OFFER_ACTION_LIMIT = {
  limit: 60,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Idempotency scopes of the offer endpoints (brief §4: idempotency keys on create-offer). */
export const OfferIdempotencyScope = {
  Start: 'offers.start',
  Accept: 'offers.accept',
  Counter: 'offers.counter',
  Decline: 'offers.decline',
  Withdraw: 'offers.withdraw',
  CancelReservation: 'offers.cancel_reservation',
} as const;
export type OfferIdempotencyScope =
  (typeof OfferIdempotencyScope)[keyof typeof OfferIdempotencyScope];

/** How long an offer endpoint's idempotency key is kept (retries within it get the same answer). */
export const OFFER_KEY_TTL_SECONDS = 24 * 3600;

/** Redis key of the cached marketplace settings (bump the version when the shape changes). */
export const MARKETPLACE_SETTINGS_CACHE_KEY = 'marketplace-settings:v1';
/** Redis key of the cached `GET /v1/settings/client` answer (Step 20). */
export const CLIENT_SETTINGS_CACHE_KEY = 'client-settings:v1';
/** Services see a settings change (admin panel, Step 20) within this time. */
export const MARKETPLACE_SETTINGS_CACHE_TTL_SECONDS = 60;
/** `GET /v1/settings/client`: browsers and CDNs may keep it this long. */
export const CLIENT_SETTINGS_CACHE_CONTROL = 'public, max-age=60, stale-while-revalidate=300';
/** `GET /v1/settings/marketplace`: browsers and CDNs may keep it this long. */
export const MARKETPLACE_SETTINGS_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=600';

/** Offer responses are personal: never stored by any cache. */
export const NO_STORE = 'private, no-store';

/*
 * Queues of bargaining (Step 15). Kept apart from the processor so the outbox routes and the
 * services can import the names without import cycles.
 */

/** Repeating jobs: expire pending offers and active reservations whose time ran out. */
export const OFFERS_MAINTENANCE_QUEUE = 'offers';

/** Repeating jobs on the maintenance queue (every minute). */
export const EXPIRE_OFFERS_JOB = 'expire-offers';
export const EXPIRE_RESERVATIONS_JOB = 'expire-reservations';

/**
 * Fed by the outbox relay with every `offer.*` event: notification center rows and push
 * notifications for the members (Step 16, `OfferPushService`).
 */
export const OFFER_EVENTS_QUEUE = 'offer-events';

/**
 * Fed by the outbox relay with `listing.sold`, `listing.archived` and `listing.expired`: closes the
 * open negotiations of that listing and ends its active reservation.
 */
export const OFFER_LISTING_EVENTS_QUEUE = 'offer-listing-events';

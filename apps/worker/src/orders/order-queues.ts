/*
 * Queues of orders (Step 17). Kept apart from the processor so the outbox routes and the services
 * can import the names without import cycles.
 */

/** Repeating job: the order deadlines (payment, meetup, escrow release, hand-over). */
export const ORDERS_MAINTENANCE_QUEUE = 'orders';
export const ORDER_TIMERS_JOB = 'order-timers';

/**
 * Fed by the outbox relay with every `order.*` event: `order.updated` notification center rows and
 * pushes for the members (and `offer.listing_available` for backup buyers when an order is
 * cancelled and the listing is available again), and from Step 20 with `payout_account.updated`
 * (the seller's `payout.activated` / `payout.needs_clarification` notice).
 */
export const ORDER_EVENTS_QUEUE = 'order-events';

/**
 * Which BullMQ queues receive each outbox event type (fan-out: one job per queue).
 *
 * Features add their routes when they start producing events, e.g. `listing.published` →
 * the search-indexing queue (Step 10). An event type with no route is marked failed by the
 * relay: an event nobody consumes is a bug, and it must not wait in the table forever.
 */
export type OutboxRoutes = Readonly<Record<string, readonly string[]>>;

// Step 3 introduces the outbox; no feature produces events yet.
export const OUTBOX_ROUTES: OutboxRoutes = {};

/** Injection token for the routes (tests provide their own). */
export const OUTBOX_ROUTES_TOKEN = Symbol('OUTBOX_ROUTES');

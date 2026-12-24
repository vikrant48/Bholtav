/*
 * Queues of moderation (Step 19). Kept apart from the processor so the outbox routes can import the
 * names without import cycles.
 */

/**
 * Fed by the outbox relay with `listing.rejected`, `listing.removed` and `listing.archived`: the
 * seller's `listing.rejected` / `listing.removed` alerts (notification center + push).
 */
export const MODERATION_ALERTS_QUEUE = 'moderation-alerts';

/**
 * Fed by the outbox relay with `user.banned` (Step 20): removes the banned user's listings that are
 * still live (the safety net of the API's ban; `AccountSanctionsService.handleBan`).
 */
export const USER_SANCTIONS_QUEUE = 'user-sanctions';

/** Repeating moderation jobs (Step 20). */
export const MODERATION_MAINTENANCE_QUEUE = 'moderation-maintenance';
/** Lifts suspensions whose end date has passed, every `LIFT_SUSPENSIONS_EVERY_MS`. */
export const LIFT_SUSPENSIONS_JOB = 'lift-suspensions';
export const LIFT_SUSPENSIONS_EVERY_MS = 5 * 60_000;

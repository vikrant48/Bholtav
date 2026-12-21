/*
 * Queues of the in-app alerts (Step 13). Kept apart from the processor so the outbox routes and the
 * services can import the names without import cycles.
 */

/** Fed by the outbox relay with `listing.published`: finds the saved searches a new listing matches. */
export const SAVED_SEARCH_MATCHING_QUEUE = 'saved-search-matching';

/** One delayed "new matches" alert job per saved search (deduplicated), plus the hourly sweep. */
export const SAVED_SEARCH_ALERTS_QUEUE = 'saved-search-alerts';
export const SEND_SAVED_SEARCH_ALERT_JOB = 'send-saved-search-alert';
/** Repeating job: schedules alerts for saved searches with pending matches but no alert job. */
export const SWEEP_SAVED_SEARCH_ALERTS_JOB = 'sweep-saved-search-alerts';

/** Fed by the outbox relay with `listing.updated`: price-drop alerts for saved listings. */
export const PRICE_DROP_ALERTS_QUEUE = 'price-drop-alerts';

/** Data of a SEND_SAVED_SEARCH_ALERT_JOB. */
export interface SavedSearchAlertJobData {
  readonly savedSearchId: string;
}

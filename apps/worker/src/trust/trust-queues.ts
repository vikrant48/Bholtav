/*
 * Queues of reviews + Trust Score (Step 18). Kept apart from the processor so the outbox routes
 * and the services can import the names without import cycles.
 */

/**
 * Fed by the outbox relay with `review.*`, `order.completed` and `payout_account.updated`: asks
 * for Trust Score recomputes and writes the review notifications (`review.requested`,
 * `review.received`).
 */
export const REVIEW_EVENTS_QUEUE = 'review-events';

/** One job per user whose Trust Score must be recomputed (`TrustScoreJobData`). */
export const TRUST_SCORE_QUEUE = 'trust-score';
export const COMPUTE_TRUST_SCORE_JOB = 'compute-trust-score';

/** Repeating jobs: the hourly review reveal and the nightly Trust Score refresh. */
export const TRUST_MAINTENANCE_QUEUE = 'trust';
export const REVIEW_REVEAL_JOB = 'review-reveal';
export const TRUST_SCORE_REFRESH_JOB = 'trust-score-refresh';

/** Data of a `compute-trust-score` job. */
export interface TrustScoreJobData {
  readonly userId: string;
}

/**
 * The job ID of a user's recompute: requests for the same user while one is waiting collapse into
 * it. BullMQ refuses custom IDs with ':'.
 */
export function trustScoreJobId(userId: string): string {
  return `trust-${userId}`;
}

import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';

/**
 * Outbox events about reviews (Step 18). Written by the API (a review was submitted) and the
 * worker (the review window ended) in the transaction that changes the review; routed by the
 * worker to its trust-score and notification queues.
 *
 * Payload: `ReviewEventPayload`. Never the rating or comment of a review that is still hidden.
 */
export const ReviewOutboxEvent = {
  /** A member rated an order (the review may still be hidden). */
  Created: 'review.created',
  /** A review became visible (both rated, or the window ended). One event per review. */
  Revealed: 'review.revealed',
} as const;
export type ReviewOutboxEventType = (typeof ReviewOutboxEvent)[keyof typeof ReviewOutboxEvent];

/** Payload of every `review.*` event. */
export interface ReviewEventPayload {
  readonly reviewId: string;
  readonly orderId: string;
  readonly reviewerId: string;
  readonly revieweeId: string;
}

/** Records a review event in the outbox (call it inside the transaction of the change). */
export function enqueueReviewEvent(
  db: Db | Tx,
  eventType: ReviewOutboxEventType,
  payload: ReviewEventPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'review',
    aggregateId: payload.reviewId,
    eventType,
    payload: { ...payload },
  });
}

/**
 * Outbox events about Trust Scores (Step 18), written by the worker when a user's score or badges
 * changed (search re-indexes the user's active listings from it).
 */
export const TrustOutboxEvent = {
  ScoreChanged: 'trust.score_changed',
} as const;
export type TrustOutboxEventType = (typeof TrustOutboxEvent)[keyof typeof TrustOutboxEvent];

/** Payload of `trust.score_changed`. */
export interface TrustScoreChangedPayload {
  readonly userId: string;
  readonly score: number;
  /** Null: the user had no score before. */
  readonly previousScore: number | null;
}

/** Records a Trust Score change in the outbox. */
export function enqueueTrustScoreChanged(
  db: Db | Tx,
  payload: TrustScoreChangedPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'user_trust',
    aggregateId: payload.userId,
    eventType: TrustOutboxEvent.ScoreChanged,
    payload: { ...payload },
  });
}

import { Injectable } from '@nestjs/common';
import {
  type ModerationCaseResolvedPayload,
  ModerationOutboxEvent,
  type OrderEventPayload,
  OrderOutboxEvent,
  type OutboxEventMessage,
  type PayoutAccountEventPayload,
  type ReviewEventPayload,
  type ReviewHiddenPayload,
  ReviewOutboxEvent,
  type UserBanPayload,
  type UserSuspensionPayload,
} from '@bholtav/db';
import { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import {
  type ReviewNotice,
  reviewReceivedNotice,
  reviewRequestedNotices,
} from './review-notifications.js';
import { TrustScoreRequests } from './trust-score-requests.js';
import { TrustRepository } from './trust.repository.js';

/** Outbox events the `review-events` queue handles (routes in outbox.routes.ts). */
export const REVIEW_QUEUE_EVENT_TYPES: readonly string[] = [
  ReviewOutboxEvent.Created,
  ReviewOutboxEvent.Revealed,
  OrderOutboxEvent.Completed,
  OrderOutboxEvent.PayoutAccountUpdated,
  // Step 19: moderation changes Trust Score inputs.
  ModerationOutboxEvent.CaseResolved,
  ModerationOutboxEvent.UserSuspended,
  ModerationOutboxEvent.UserUnsuspended,
  ModerationOutboxEvent.ReviewHidden,
  // Step 20: bans, like suspensions.
  ModerationOutboxEvent.UserBanned,
  ModerationOutboxEvent.UserUnbanned,
];

/** What one event led to. */
export interface ReviewEventResult {
  readonly recomputes: number;
  readonly notifications: number;
}

/**
 * Outbox events that change a Trust Score or ask for a review (Step 18):
 *
 * - `order.completed`: recompute both members (a completed deal) and ask both to rate the order
 *   (`review.requested`);
 * - `review.created`: recompute the reviewee (a hidden review does not count yet, but a reveal may
 *   have happened in the same transaction);
 * - `review.revealed`: recompute the reviewee and tell them (`review.received`);
 * - `payout_account.updated`: recompute the seller (`id_verified` follows the KYC status);
 * - Step 19: `moderation.case_resolved` (upheld reports lower the score): recompute the case's
 *   subject and every user reported in it; `user.suspended` / `user.unsuspended` (Step 20:
 *   also `user.banned` / `user.unbanned`): recompute the user; `review.hidden` (a hidden review no longer counts): recompute the reviewee.
 *
 * Idempotent: recomputes are deduplicated per user, and each notification row's dedupe key is the
 * outbox event ID, the recipient and the type, so a redelivered event never notifies twice.
 */
@Injectable()
export class ReviewEventsService {
  constructor(
    private readonly repository: TrustRepository,
    private readonly requests: TrustScoreRequests,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  async handle(
    event: Pick<OutboxEventMessage, 'id' | 'eventType' | 'payload'>,
  ): Promise<ReviewEventResult> {
    switch (event.eventType) {
      case OrderOutboxEvent.Completed: {
        const payload = event.payload as unknown as OrderEventPayload;
        const recomputes = await this.requests.request([payload.buyerId, payload.sellerId]);
        const order = await this.repository.completedOrderContext(payload.orderId);
        const notices = order === undefined ? [] : reviewRequestedNotices(payload.orderId, order);
        return { recomputes, notifications: await this.notify(event.id, notices) };
      }
      case ReviewOutboxEvent.Created: {
        const payload = event.payload as unknown as ReviewEventPayload;
        return { recomputes: await this.requests.request([payload.revieweeId]), notifications: 0 };
      }
      case ReviewOutboxEvent.Revealed: {
        const payload = event.payload as unknown as ReviewEventPayload;
        const recomputes = await this.requests.request([payload.revieweeId]);
        const review = await this.repository.revealedReviewContext(payload.reviewId);
        const notices = review === undefined ? [] : [reviewReceivedNotice(review)];
        return { recomputes, notifications: await this.notify(event.id, notices) };
      }
      case OrderOutboxEvent.PayoutAccountUpdated: {
        const payload = event.payload as unknown as PayoutAccountEventPayload;
        return { recomputes: await this.requests.request([payload.userId]), notifications: 0 };
      }
      case ModerationOutboxEvent.CaseResolved: {
        const payload = event.payload as unknown as ModerationCaseResolvedPayload;
        // Whatever the resolution, the case's reports were upheld or dismissed: both can change a
        // score (a recompute that changes nothing is cheap and deduplicated per user).
        const reported = await this.repository.reportedUsersOfCase(payload.caseId);
        const users =
          payload.subjectUserId === null ? reported : [payload.subjectUserId, ...reported];
        return { recomputes: await this.requests.request(users), notifications: 0 };
      }
      case ModerationOutboxEvent.UserSuspended:
      case ModerationOutboxEvent.UserUnsuspended:
      case ModerationOutboxEvent.UserBanned:
      case ModerationOutboxEvent.UserUnbanned: {
        const payload = event.payload as unknown as UserSuspensionPayload | UserBanPayload;
        return { recomputes: await this.requests.request([payload.userId]), notifications: 0 };
      }
      case ModerationOutboxEvent.ReviewHidden: {
        const payload = event.payload as unknown as ReviewHiddenPayload;
        return { recomputes: await this.requests.request([payload.revieweeId]), notifications: 0 };
      }
      default:
        throw new Error(`Unknown review event ${event.eventType}`);
    }
  }

  private async notify(eventId: string, notices: readonly ReviewNotice[]): Promise<number> {
    if (notices.length === 0) return 0;
    const saved = await this.dispatcher.notify(
      notices.map((notice) => ({
        userId: notice.userId,
        content: notice.content,
        dedupeKey: `${eventId}:${notice.userId}:${notice.content.type}`,
      })),
    );
    return saved.length;
  }
}

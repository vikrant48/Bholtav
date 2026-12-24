import type { NotificationContent } from '@bholtav/validation';
import type { CompletedOrderContext, RevealedReviewContext } from './trust.repository.js';

/** One notification a review-related event leads to. */
export interface ReviewNotice {
  readonly userId: string;
  readonly content: NotificationContent;
}

/**
 * `review.requested` for both members of a completed order ("rate your deal with X"), named after
 * the other member (null: deleted account). None once the review window ended.
 */
export function reviewRequestedNotices(
  orderId: string,
  order: CompletedOrderContext,
): ReviewNotice[] {
  if (!order.reviewOpen) return [];
  return [
    { userId: order.buyerId, otherUserName: order.sellerName },
    { userId: order.sellerId, otherUserName: order.buyerName },
  ].map(({ userId, otherUserName }) => ({
    userId,
    content: {
      type: 'review.requested',
      data: { orderId, listingTitle: order.listingTitle, otherUserName },
    },
  }));
}

/** `review.received` for the reviewee once a review of them is visible. */
export function reviewReceivedNotice(review: RevealedReviewContext): ReviewNotice {
  return {
    userId: review.revieweeId,
    content: {
      type: 'review.received',
      data: {
        orderId: review.orderId,
        listingTitle: review.listingTitle,
        reviewerName: review.reviewerName,
        rating: review.rating,
      },
    },
  };
}

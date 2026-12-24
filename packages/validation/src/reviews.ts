import type { OrderStatus } from '@bholtav/shared-types';
import { z } from 'zod';
import { findContactDetails } from './contact-details.js';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';

/*
 * Reviews (Step 18, brief §2 "Both users rate each other").
 *
 * After a COMPLETED order (not refunded or cancelled) the buyer and the seller may each rate the
 * other once (1–5 stars + an optional comment), within `review_window_days` (14) after the order
 * was completed. Reviews are DOUBLE-BLIND (user decision): a review is hidden from everyone but its
 * author until both sides have rated or the window has ended; then both become visible at once
 * (`visible_at`). Reviews cannot be edited or deleted by users.
 *
 * Comments are public: contact details (phone numbers, UPI IDs, email addresses) are refused
 * (`review.contact_details_blocked`). Pure rules: the caller passes `now` (the database clock on
 * the server).
 */

const timestampSchema = z.iso.datetime({ offset: true });
const DAY_MS = 86_400_000;

/** The side a review was written from. */
export const REVIEWER_ROLES = ['buyer', 'seller'] as const;
export type ReviewerRole = (typeof REVIEWER_ROLES)[number];

export const MIN_RATING = 1;
export const MAX_RATING = 5;
export const MAX_REVIEW_COMMENT_LENGTH = 1000;
/** Days after completion during which both sides may rate (`marketplace_settings`). */
export const DEFAULT_REVIEW_WINDOW_DAYS = 14;

/** Error codes of the review endpoints. Clients translate them. */
export const ReviewErrorCode = {
  /** No such order or user, or the caller is not a member of the order. */
  NotFound: 'review.not_found',
  /** The caller cannot rate this order. */
  NotAllowed: 'review.not_allowed',
  /** Only completed orders can be rated. */
  OrderNotCompleted: 'review.order_not_completed',
  /** The caller already rated this order (reviews cannot be changed). */
  AlreadyReviewed: 'review.already_reviewed',
  /** The time to rate this order has ended. */
  WindowClosed: 'review.window_closed',
  /** The comment contains a phone number, UPI ID or email address. */
  ContactDetailsBlocked: 'review.contact_details_blocked',
} as const;
export type ReviewErrorCode = (typeof ReviewErrorCode)[keyof typeof ReviewErrorCode];

// ── Requests ──────────────────────────────────────────────────────────────

/**
 * POST /v1/orders/{id}/review (with an `Idempotency-Key` header). Leave `comment` out for none.
 * The server (and the apps, before sending) also refuse comments with contact details
 * (`reviewCommentError`).
 */
export const createReviewSchema = z
  .strictObject(
    {
      rating: z
        .number({ error: ValidationMessage.ReviewRatingInvalid })
        .int({ error: ValidationMessage.ReviewRatingInvalid })
        .min(MIN_RATING, { error: ValidationMessage.ReviewRatingInvalid })
        .max(MAX_RATING, { error: ValidationMessage.ReviewRatingInvalid }),
      comment: z
        .string({ error: ValidationMessage.Invalid })
        .trim()
        .min(1, { error: ValidationMessage.ReviewCommentEmpty })
        .max(MAX_REVIEW_COMMENT_LENGTH, { error: ValidationMessage.ReviewCommentTooLong })
        .optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'CreateReviewRequest' });
export type CreateReviewRequest = z.output<typeof createReviewSchema>;

/** `review.contact_details_blocked` when a (public) comment shares contact details, else null. */
export function reviewCommentError(
  comment: string | null | undefined,
): typeof ReviewErrorCode.ContactDetailsBlocked | null {
  if (comment === undefined || comment === null) return null;
  return findContactDetails(comment).length > 0 ? ReviewErrorCode.ContactDetailsBlocked : null;
}

/** GET /v1/users/{id}/reviews query. */
export const reviewsQuerySchema = paginationQuerySchema;
export type ReviewsQuery = z.output<typeof reviewsQuerySchema>;

// ── Rules ─────────────────────────────────────────────────────────────────

/** The end of the time to rate an order completed at `completedAt`. */
export function reviewDeadline(completedAt: Date, reviewWindowDays: number): Date {
  return new Date(completedAt.getTime() + reviewWindowDays * DAY_MS);
}

/** What the review rules need to know about an order. */
export interface ReviewableOrder {
  readonly status: OrderStatus;
  readonly completedAt: Date | null;
}

/**
 * Whether a member may rate the order now: null if yes, else the error code. `alreadyReviewed`:
 * the member has rated it before.
 */
export function reviewEligibility(
  order: ReviewableOrder,
  alreadyReviewed: boolean,
  now: Date,
  reviewWindowDays: number,
): ReviewErrorCode | null {
  if (order.status !== 'completed' || order.completedAt === null) {
    return ReviewErrorCode.OrderNotCompleted;
  }
  if (alreadyReviewed) return ReviewErrorCode.AlreadyReviewed;
  if (now.getTime() >= reviewDeadline(order.completedAt, reviewWindowDays).getTime()) {
    return ReviewErrorCode.WindowClosed;
  }
  return null;
}

/** Whether a review is visible to people other than its author. */
export function isReviewVisible(visibleAt: Date | string | null, now: Date): boolean {
  if (visibleAt === null) return false;
  const time = typeof visibleAt === 'string' ? Date.parse(visibleAt) : visibleAt.getTime();
  return time <= now.getTime();
}

// ── Responses ─────────────────────────────────────────────────────────────

/**
 * A review. Others see only visible reviews; the author always sees their own. The reviewer's
 * public name and photo only (null name: deleted account).
 */
export const reviewSchema = z
  .object({
    id: z.uuid(),
    rating: z.number().int().min(MIN_RATING).max(MAX_RATING),
    comment: z.string().nullable(),
    reviewerRole: z.enum(REVIEWER_ROLES),
    reviewer: z.object({
      id: z.uuid(),
      displayName: z.string().nullable(),
      avatarUrl: z.url().nullable(),
    }),
    createdAt: timestampSchema,
  })
  .meta({ id: 'Review' });
export type Review = z.output<typeof reviewSchema>;

/** GET /v1/users/{id}/reviews: visible reviews received, newest first. */
export const reviewsPageSchema = cursorPageSchema(reviewSchema).meta({ id: 'ReviewsPage' });
export type ReviewsPage = z.output<typeof reviewsPageSchema>;

/** The reviews part of an order as one member sees it (`Order.review`). */
export const orderReviewStateSchema = z
  .object({
    /** The caller may rate now (also as the `review` allowed action). */
    canReview: z.boolean(),
    /** Rate before this (null when the order is not completed). */
    deadline: timestampSchema.nullable(),
    /** The caller's review (always shown to its author, even while hidden from others). */
    mine: reviewSchema.nullable(),
    /** The other side's review, only once visible. */
    theirs: reviewSchema.nullable(),
    /** The caller rated; their review stays hidden until the other side rates or time runs out. */
    waitingForOther: z.boolean(),
  })
  .meta({ id: 'OrderReviewState' });
export type OrderReviewState = z.output<typeof orderReviewStateSchema>;

/** The review state of an order that cannot be rated (not completed). */
export const NO_ORDER_REVIEW: OrderReviewState = Object.freeze({
  canReview: false,
  deadline: null,
  mine: null,
  theirs: null,
  waitingForOther: false,
});

/** What `orderReviewState` needs: the member's and the other side's review, if any. */
export interface OrderReviewInput {
  readonly order: ReviewableOrder;
  /** The caller's review and when it became visible (null: still hidden). */
  readonly mine: { readonly review: Review; readonly visibleAt: Date | null } | null;
  /** The other side's review and when it became visible (null: still hidden). */
  readonly theirs: { readonly review: Review; readonly visibleAt: Date | null } | null;
  readonly now: Date;
  readonly reviewWindowDays: number;
}

/** The review state of an order for one member (double-blind: theirs only once visible). */
export function orderReviewState(input: OrderReviewInput): OrderReviewState {
  const { order, mine, theirs, now, reviewWindowDays } = input;
  if (order.status !== 'completed' || order.completedAt === null) return NO_ORDER_REVIEW;
  const theirsVisible = theirs !== null && isReviewVisible(theirs.visibleAt, now);
  return {
    canReview: reviewEligibility(order, mine !== null, now, reviewWindowDays) === null,
    deadline: reviewDeadline(order.completedAt, reviewWindowDays).toISOString(),
    mine: mine?.review ?? null,
    theirs: theirsVisible ? theirs.review : null,
    waitingForOther: mine !== null && !isReviewVisible(mine.visibleAt, now),
  };
}

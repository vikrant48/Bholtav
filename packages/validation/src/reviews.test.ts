import { describe, expect, it } from 'vitest';
import {
  createReviewSchema,
  orderReviewState,
  type Review,
  reviewCommentError,
  ReviewErrorCode,
  reviewEligibility,
} from './reviews.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const DAY = 86_400_000;
const completed = { status: 'completed' as const, completedAt: new Date(NOW.getTime() - DAY) };

const review = (id: string): Review => ({
  id,
  rating: 5,
  comment: null,
  reviewerRole: 'buyer',
  reviewer: { id, displayName: 'Asha', avatarUrl: null },
  createdAt: NOW.toISOString(),
});

describe('createReviewSchema', () => {
  it('accepts 1–5 whole stars and a trimmed optional comment', () => {
    expect(createReviewSchema.parse({ rating: 4, comment: '  Smooth deal  ' })).toEqual({
      rating: 4,
      comment: 'Smooth deal',
    });
    expect(createReviewSchema.parse({ rating: 1 })).toEqual({ rating: 1 });
    for (const rating of [0, 6, 4.5, '5']) {
      expect(createReviewSchema.safeParse({ rating }).success, String(rating)).toBe(false);
    }
    expect(createReviewSchema.safeParse({ rating: 5, comment: '   ' }).success).toBe(false);
    expect(createReviewSchema.safeParse({ rating: 5, comment: 'x'.repeat(1001) }).success).toBe(
      false,
    );
  });

  it('refuses contact details in the public comment', () => {
    expect(reviewCommentError('Call me on 98765 43210')).toBe(
      ReviewErrorCode.ContactDetailsBlocked,
    );
    expect(reviewCommentError('Paid ₹12,500, item as described')).toBeNull();
    expect(reviewCommentError(undefined)).toBeNull();
  });
});

describe('review rules', () => {
  it('allows one review per member of a completed order within the window', () => {
    expect(reviewEligibility(completed, false, NOW, 14)).toBeNull();
    expect(reviewEligibility(completed, true, NOW, 14)).toBe(ReviewErrorCode.AlreadyReviewed);
    expect(reviewEligibility(completed, false, new Date(NOW.getTime() + 13 * DAY), 14)).toBe(
      ReviewErrorCode.WindowClosed,
    );
    expect(reviewEligibility({ status: 'refunded', completedAt: null }, false, NOW, 14)).toBe(
      ReviewErrorCode.OrderNotCompleted,
    );
  });

  it('keeps reviews double-blind until both rated or the window ended', () => {
    const base = { order: completed, now: NOW, reviewWindowDays: 14 };
    const waiting = orderReviewState({
      ...base,
      mine: { review: review('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70'), visibleAt: null },
      theirs: null,
    });
    expect(waiting).toMatchObject({ canReview: false, waitingForOther: true, theirs: null });

    const hiddenTheirs = orderReviewState({
      ...base,
      mine: null,
      theirs: { review: review('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71'), visibleAt: null },
    });
    expect(hiddenTheirs).toMatchObject({ canReview: true, theirs: null, waitingForOther: false });
    expect(hiddenTheirs.deadline).toBe(
      new Date(completed.completedAt.getTime() + 14 * DAY).toISOString(),
    );

    const both = orderReviewState({
      ...base,
      mine: { review: review('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70'), visibleAt: NOW },
      theirs: { review: review('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71'), visibleAt: NOW },
    });
    expect(both.theirs?.id).toBe('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71');
    expect(both.waitingForOther).toBe(false);
  });
});

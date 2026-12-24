import { computeTrustScore, TRUST_FORMULA_VERSION } from '@bholtav/validation';
import { reviewReceivedNotice, reviewRequestedNotices } from './review-notifications.js';
import { toTrustScoreInput, toUserTrustRow, trustChanged } from './trust-inputs.js';

const NOW = new Date('2026-12-24T10:00:00.000Z');

describe('trust inputs', () => {
  it('maps raw query values (bigint strings, float median) to the score input and row', () => {
    const input = toTrustScoreInput(
      {
        phoneVerified: true,
        emailVerified: false,
        idVerified: true,
        ratingCount: '6',
        ratingSum: '29',
        completedSales: '12',
        completedPurchases: '1',
        accountCreatedAt: '2025-06-01T00:00:00.000Z',
      },
      { medianSeconds: 1799.6, replied: '7' },
      0,
    );
    expect(input).toMatchObject({
      ratingCount: 6,
      ratingSum: 29,
      completedSales: 12,
      completedPurchases: 1,
      medianResponseSeconds: 1800,
      respondedConversations: 7,
      upheldReports: 0,
    });
    const result = computeTrustScore(input, NOW);
    expect(result.badges).toEqual([
      'phone_verified',
      'id_verified',
      'top_rated',
      'quick_responder',
      'experienced_seller',
    ]);
    const row = toUserTrustRow('u1', input, result, NOW);
    expect(row).toMatchObject({
      userId: 'u1',
      score: result.score,
      isNew: false,
      ratingAvg: 4.83,
      ratingCount: 6,
      medianResponseSeconds: 1800,
      formulaVersion: TRUST_FORMULA_VERSION,
    });
  });

  it('treats a user without deals or replies as new with an unknown response time', () => {
    const input = toTrustScoreInput(
      {
        phoneVerified: true,
        emailVerified: false,
        idVerified: false,
        ratingCount: '0',
        ratingSum: '0',
        completedSales: '0',
        completedPurchases: '0',
        accountCreatedAt: NOW,
      },
      { medianSeconds: null, replied: '0' },
      0,
    );
    expect(input.medianResponseSeconds).toBeNull();
    const result = computeTrustScore(input, NOW);
    expect(result.isNew).toBe(true);
    expect(result.badges).toEqual(['new', 'phone_verified']);
    expect(toUserTrustRow('u2', input, result, NOW).ratingAvg).toBeNull();
  });

  it('announces a change of score, "New" state or badges only', () => {
    const before = { score: 60, isNew: false, badges: ['phone_verified', 'top_rated'] };
    expect(trustChanged(undefined, before)).toBe(true);
    const reordered = { ...before, badges: ['top_rated', 'phone_verified'] };
    expect(trustChanged(before, reordered)).toBe(false);
    expect(trustChanged(before, { ...before, score: 61 })).toBe(true);
    expect(trustChanged(before, { ...before, badges: ['phone_verified'] })).toBe(true);
  });
});

describe('review notifications', () => {
  const order = {
    buyerId: 'buyer',
    sellerId: 'seller',
    listingTitle: 'Sheesham bookshelf',
    buyerName: 'Asha',
    sellerName: null,
    reviewOpen: true,
  };

  it('asks both members to rate, each named after the other', () => {
    const notices = reviewRequestedNotices('order-1', order);
    expect(notices).toEqual([
      {
        userId: 'buyer',
        content: {
          type: 'review.requested',
          data: { orderId: 'order-1', listingTitle: 'Sheesham bookshelf', otherUserName: null },
        },
      },
      {
        userId: 'seller',
        content: {
          type: 'review.requested',
          data: { orderId: 'order-1', listingTitle: 'Sheesham bookshelf', otherUserName: 'Asha' },
        },
      },
    ]);
    expect(reviewRequestedNotices('order-1', { ...order, reviewOpen: false })).toEqual([]);
  });

  it('tells the reviewee about a visible review', () => {
    expect(
      reviewReceivedNotice({
        revieweeId: 'seller',
        orderId: 'order-1',
        rating: 5,
        listingTitle: 'Sheesham bookshelf',
        reviewerName: 'Asha',
      }),
    ).toEqual({
      userId: 'seller',
      content: {
        type: 'review.received',
        data: {
          orderId: 'order-1',
          listingTitle: 'Sheesham bookshelf',
          reviewerName: 'Asha',
          rating: 5,
        },
      },
    });
  });
});

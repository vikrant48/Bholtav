import { describe, expect, it } from 'vitest';
import {
  computeTrustScore,
  reportPenalty,
  responseTimeBucket,
  trustBadges,
  trustHints,
  type TrustScoreInput,
} from './trust-score.js';
import { provisionalTrustSummary, toTrustSummary } from './trust.js';

const NOW = new Date('2026-12-24T12:00:00Z');
const DAY = 86_400_000;

const NEW_USER: TrustScoreInput = {
  phoneVerified: true,
  emailVerified: false,
  idVerified: false,
  ratingCount: 0,
  ratingSum: 0,
  completedSales: 0,
  completedPurchases: 0,
  medianResponseSeconds: null,
  respondedConversations: 0,
  accountCreatedAt: NOW,
  upheldReports: 0,
};

const PERFECT_SELLER: TrustScoreInput = {
  phoneVerified: true,
  emailVerified: true,
  idVerified: true,
  ratingCount: 40,
  ratingSum: 200,
  completedSales: 25,
  completedPurchases: 5,
  medianResponseSeconds: 600,
  respondedConversations: 30,
  accountCreatedAt: new Date(NOW.getTime() - 730 * DAY),
  upheldReports: 0,
};

describe('computeTrustScore', () => {
  it('scores a brand-new user from the prior and the verified phone, shown as New', () => {
    const result = computeTrustScore(NEW_USER, NOW);
    // 10 (phone) + 21.875 (prior 3.5 stars) + 5 (response time unknown) = 36.875.
    expect(result.score).toBe(37);
    expect(result.isNew).toBe(true);
    expect(result.badges).toEqual(['new', 'phone_verified']);
    expect(result.ratingAvg).toBeNull();
    expect(result.components).toMatchObject({ phoneVerified: 10, deals: 0, responseTime: 5 });
  });

  it('gives a verified, fast, well-rated and experienced seller a high score and every badge', () => {
    const result = computeTrustScore(PERFECT_SELLER, NOW);
    // 20 + 35 × (4.8333 − 1) / 4 + 15 + 10 + 10 = 88.54.
    expect(result.score).toBe(89);
    expect(result.isNew).toBe(false);
    expect(result.ratingAvg).toBe(5);
    expect(result.badges).toEqual([
      'phone_verified',
      'id_verified',
      'top_rated',
      'quick_responder',
      'experienced_seller',
    ]);
    expect(trustHints(result.components)).toEqual([]);
  });

  it('pulls the score down with many 1-star reviews', () => {
    const oneStar = { ...PERFECT_SELLER, ratingCount: 30, ratingSum: 30 };
    const result = computeTrustScore(oneStar, NOW);
    expect(result.ratingAvg).toBe(1);
    expect(result.components.ratings).toBeLessThan(4);
    expect(result.score).toBeLessThan(computeTrustScore(PERFECT_SELLER, NOW).score - 25);
    expect(result.badges).not.toContain('top_rated');
    expect(trustHints(result.components)).toContain('get_good_reviews');
  });

  it('applies −10 per upheld report, at most −30, and never goes below 0', () => {
    expect(reportPenalty(0)).toBe(0);
    expect(reportPenalty(1)).toBe(-10);
    expect(reportPenalty(5)).toBe(-30);
    const reported = computeTrustScore(
      { ...NEW_USER, phoneVerified: false, upheldReports: 7 },
      NOW,
    );
    expect(reported.components.reportsPenalty).toBe(-30);
    expect(reported.score).toBe(0);
    expect(computeTrustScore({ ...PERFECT_SELLER, upheldReports: 2 }, NOW).score).toBe(69);
  });

  it('awards badges exactly at their thresholds', () => {
    const base = { ...NEW_USER, completedPurchases: 1 };
    expect(trustBadges({ ...base, ratingCount: 5, ratingSum: 23 })).toContain('top_rated');
    expect(trustBadges({ ...base, ratingCount: 4, ratingSum: 20 })).not.toContain('top_rated');
    expect(trustBadges({ ...base, ratingCount: 6, ratingSum: 26 })).not.toContain('top_rated');

    const replies = { medianResponseSeconds: 3600, respondedConversations: 5 };
    expect(trustBadges({ ...base, ...replies })).toContain('quick_responder');
    expect(trustBadges({ ...base, ...replies, medianResponseSeconds: 3601 })).not.toContain(
      'quick_responder',
    );
    expect(trustBadges({ ...base, ...replies, respondedConversations: 4 })).not.toContain(
      'quick_responder',
    );

    expect(trustBadges({ ...base, completedSales: 10 })).toContain('experienced_seller');
    expect(trustBadges({ ...base, completedSales: 9, completedPurchases: 50 })).not.toContain(
      'experienced_seller',
    );
    expect(trustBadges(base)).not.toContain('new');
    expect(trustBadges({ ...base, idVerified: true })).toContain('id_verified');
  });
});

describe('trust summaries', () => {
  it('buckets the response time only with enough replied chats', () => {
    expect(responseTimeBucket(1800, 3)).toBe('within_hour');
    expect(responseTimeBucket(7200, 3)).toBe('within_day');
    expect(responseTimeBucket(90_000, 3)).toBe('slower');
    expect(responseTimeBucket(60, 2)).toBeNull();
    expect(responseTimeBucket(null, 10)).toBeNull();
  });

  it('hides the number while the user is new', () => {
    const stored = {
      score: 37,
      isNew: true,
      badges: ['new', 'phone_verified', 'retired_badge'],
      ratingAvg: null,
      ratingCount: 0,
      completedSales: 0,
      medianResponseSeconds: null,
      respondedConversations: 0,
    };
    expect(toTrustSummary(stored)).toMatchObject({
      score: null,
      isNew: true,
      badges: ['new', 'phone_verified'],
    });
    expect(toTrustSummary({ ...stored, isNew: false, badges: [] }).score).toBe(37);
    expect(provisionalTrustSummary({ phoneVerified: true })).toMatchObject({
      score: null,
      isNew: true,
      badges: ['new', 'phone_verified'],
    });
  });
});

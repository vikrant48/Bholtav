import { z } from 'zod';

/*
 * Trust Score (Step 18, brief §2 "Both users rate each other → builds a Trust Score").
 *
 * A number from 0 to 100 per user, computed by the worker (`trust-score` queue) from:
 * verifications, ratings received, response time in chat, completed deals, upheld reports and
 * account age. PURE: no database and no clock (the caller passes `now`). The worker stores the
 * result in `user_trust` with `TRUST_FORMULA_VERSION`; change the version whenever a weight or a
 * rule below changes, so stored scores can be recomputed.
 *
 * Users with no completed deal (as buyer or seller) are shown as "New" instead of the number
 * (user decision); the score is still computed and used for ranking.
 */

/** Bump when a weight or rule changes (stored in `user_trust.formula_version`). */
export const TRUST_FORMULA_VERSION = 1;

// ── Weights (points) ──────────────────────────────────────────────────────

/** Verifications: at most 20 points. */
export const PHONE_VERIFIED_POINTS = 10;
export const EMAIL_VERIFIED_POINTS = 4;
/** Secure Pay KYC done (payout account `activated`). */
export const ID_VERIFIED_POINTS = 6;
export const VERIFICATION_MAX_POINTS =
  PHONE_VERIFIED_POINTS + EMAIL_VERIFIED_POINTS + ID_VERIFIED_POINTS;

/** Ratings: at most 35 points, from a Bayesian average (few reviews stay near the prior). */
export const RATING_MAX_POINTS = 35;
/** The prior: every user starts as if they had `RATING_PRIOR_WEIGHT` reviews of this average. */
export const RATING_PRIOR_MEAN = 3.5;
export const RATING_PRIOR_WEIGHT = 5;

/** Completed deals (sales + purchases): at most 15 points, logarithmic, full at 20 deals. */
export const DEALS_MAX_POINTS = 15;
export const DEALS_FOR_MAX_POINTS = 20;

/** Response time: at most 10 points (median first reply as a seller in the last 90 days). */
export const RESPONSE_MAX_POINTS = 10;
/** Replied conversations needed before the median counts (else `RESPONSE_UNKNOWN_POINTS`). */
export const RESPONSE_MIN_CONVERSATIONS = 3;
export const RESPONSE_UNKNOWN_POINTS = 5;
/** Days of chats the response time is measured over. */
export const RESPONSE_WINDOW_DAYS = 90;
/** Median first reply → points (first matching bucket). Slower than the last bucket: 1 point. */
export const RESPONSE_TIME_POINTS: readonly {
  readonly maxSeconds: number;
  readonly points: number;
}[] = [
  { maxSeconds: 3600, points: 10 },
  { maxSeconds: 6 * 3600, points: 7 },
  { maxSeconds: 24 * 3600, points: 4 },
];
export const RESPONSE_SLOW_POINTS = 1;

/** Account age: at most 10 points, full after a year. */
export const ACCOUNT_AGE_MAX_POINTS = 10;
export const ACCOUNT_AGE_FULL_DAYS = 365;

/** Reports: minus 10 points per upheld report in the last 180 days, at most minus 30. */
export const REPORT_PENALTY_POINTS = 10;
export const REPORT_PENALTY_MAX_POINTS = 30;
export const REPORT_WINDOW_DAYS = 180;

// ── Badges ────────────────────────────────────────────────────────────────

/**
 * Badges shown on the seller card and the profile (user decision), in display order:
 * - `new`: no completed deal yet (shown instead of the score);
 * - `phone_verified`: a verified phone number;
 * - `id_verified`: Secure Pay KYC done (payout account activated);
 * - `top_rated`: average ≥ 4.5 from ≥ 5 visible reviews;
 * - `quick_responder`: median first reply ≤ 1 hour over the last 90 days, ≥ 5 chats replied;
 * - `experienced_seller`: ≥ 10 completed sales.
 */
export const TRUST_BADGES = [
  'new',
  'phone_verified',
  'id_verified',
  'top_rated',
  'quick_responder',
  'experienced_seller',
] as const;
export type TrustBadge = (typeof TRUST_BADGES)[number];

export const TOP_RATED_MIN_AVERAGE = 4.5;
export const TOP_RATED_MIN_REVIEWS = 5;
export const QUICK_RESPONDER_MAX_SECONDS = 3600;
export const QUICK_RESPONDER_MIN_CONVERSATIONS = 5;
export const EXPERIENCED_SELLER_MIN_SALES = 10;

// ── Computation ───────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** What the worker gathers about a user. Counts are whole numbers ≥ 0. */
export interface TrustScoreInput {
  readonly phoneVerified: boolean;
  readonly emailVerified: boolean;
  /** Secure Pay KYC done (seller payout account `activated`). */
  readonly idVerified: boolean;
  /** Visible reviews received: how many, and the sum of their ratings (1–5 each). */
  readonly ratingCount: number;
  readonly ratingSum: number;
  /** Completed orders as the seller and as the buyer. */
  readonly completedSales: number;
  readonly completedPurchases: number;
  /** Median seconds to the first reply as a seller over `RESPONSE_WINDOW_DAYS` (null: none). */
  readonly medianResponseSeconds: number | null;
  /** Conversations the user replied to in that window. */
  readonly respondedConversations: number;
  readonly accountCreatedAt: Date;
  /** Upheld reports in the last `REPORT_WINDOW_DAYS` (0 until Step 19 adds reports). */
  readonly upheldReports: number;
}

/** Points per part (stored in `user_trust.components`; "how to improve" hints use them). */
export const trustComponentsSchema = z
  .object({
    phoneVerified: z.number(),
    emailVerified: z.number(),
    idVerified: z.number(),
    ratings: z.number(),
    deals: z.number(),
    responseTime: z.number(),
    accountAge: z.number(),
    /** Zero or negative. */
    reportsPenalty: z.number(),
  })
  .meta({ id: 'TrustComponents' });
export type TrustComponents = z.output<typeof trustComponentsSchema>;

export interface TrustScoreResult {
  /** 0–100, an integer. */
  readonly score: number;
  /** No completed deal yet: show "New" instead of the score. */
  readonly isNew: boolean;
  /** In `TRUST_BADGES` order. */
  readonly badges: TrustBadge[];
  readonly components: TrustComponents;
  /** Plain average of the visible reviews (2 decimals), null without reviews. */
  readonly ratingAvg: number | null;
}

function count(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rating points: `35 × (avg' − 1) / 4` with `avg' = (sum + 3.5 × 5) / (count + 5)`. */
export function ratingPoints(ratingCount: number, ratingSum: number): number {
  const reviews = count(ratingCount);
  const sum = clamp(ratingSum, reviews, reviews * 5);
  const bayesian =
    (sum + RATING_PRIOR_MEAN * RATING_PRIOR_WEIGHT) / (reviews + RATING_PRIOR_WEIGHT);
  return (RATING_MAX_POINTS * (bayesian - 1)) / 4;
}

/** Deal points: `15 × min(1, log2(1 + deals) / log2(1 + 20))`. */
export function dealPoints(deals: number): number {
  const ratio = Math.log2(1 + count(deals)) / Math.log2(1 + DEALS_FOR_MAX_POINTS);
  return DEALS_MAX_POINTS * Math.min(1, ratio);
}

/** Response time points from the median first reply (not enough chats: 5). */
export function responseTimePoints(
  medianResponseSeconds: number | null,
  respondedConversations: number,
): number {
  if (
    medianResponseSeconds === null ||
    count(respondedConversations) < RESPONSE_MIN_CONVERSATIONS
  ) {
    return RESPONSE_UNKNOWN_POINTS;
  }
  const bucket = RESPONSE_TIME_POINTS.find(
    (entry) => Math.max(0, medianResponseSeconds) <= entry.maxSeconds,
  );
  return bucket?.points ?? RESPONSE_SLOW_POINTS;
}

/** Account age points: `10 × min(1, ageDays / 365)`. */
export function accountAgePoints(accountCreatedAt: Date, now: Date): number {
  const ageDays = Math.max(0, (now.getTime() - accountCreatedAt.getTime()) / DAY_MS);
  return ACCOUNT_AGE_MAX_POINTS * Math.min(1, ageDays / ACCOUNT_AGE_FULL_DAYS);
}

/** Report penalty: `−10` per upheld report, at most `−30`. */
export function reportPenalty(upheldReports: number): number {
  const penalty = Math.min(REPORT_PENALTY_MAX_POINTS, count(upheldReports) * REPORT_PENALTY_POINTS);
  return penalty === 0 ? 0 : -penalty;
}

/** Plain average of the visible reviews, 2 decimals (null without reviews). */
export function ratingAverage(ratingCount: number, ratingSum: number): number | null {
  const reviews = count(ratingCount);
  if (reviews === 0) return null;
  return round2(clamp(ratingSum / reviews, 1, 5));
}

/** The badges a user has earned, in `TRUST_BADGES` order. */
export function trustBadges(input: TrustScoreInput): TrustBadge[] {
  const deals = count(input.completedSales) + count(input.completedPurchases);
  const average = ratingAverage(input.ratingCount, input.ratingSum);
  const earned: Record<TrustBadge, boolean> = {
    new: deals === 0,
    phone_verified: input.phoneVerified,
    id_verified: input.idVerified,
    top_rated:
      average !== null &&
      average >= TOP_RATED_MIN_AVERAGE &&
      count(input.ratingCount) >= TOP_RATED_MIN_REVIEWS,
    quick_responder:
      input.medianResponseSeconds !== null &&
      input.medianResponseSeconds <= QUICK_RESPONDER_MAX_SECONDS &&
      count(input.respondedConversations) >= QUICK_RESPONDER_MIN_CONVERSATIONS,
    experienced_seller: count(input.completedSales) >= EXPERIENCED_SELLER_MIN_SALES,
  };
  return TRUST_BADGES.filter((badge) => earned[badge]);
}

/** Computes a user's Trust Score, badges and points per part. */
export function computeTrustScore(input: TrustScoreInput, now: Date): TrustScoreResult {
  const components: TrustComponents = {
    phoneVerified: input.phoneVerified ? PHONE_VERIFIED_POINTS : 0,
    emailVerified: input.emailVerified ? EMAIL_VERIFIED_POINTS : 0,
    idVerified: input.idVerified ? ID_VERIFIED_POINTS : 0,
    ratings: round2(ratingPoints(input.ratingCount, input.ratingSum)),
    deals: round2(dealPoints(count(input.completedSales) + count(input.completedPurchases))),
    responseTime: responseTimePoints(input.medianResponseSeconds, input.respondedConversations),
    accountAge: round2(accountAgePoints(input.accountCreatedAt, now)),
    reportsPenalty: reportPenalty(input.upheldReports),
  };
  const total = Object.values(components).reduce((sum, points) => sum + points, 0);
  const deals = count(input.completedSales) + count(input.completedPurchases);
  return {
    score: Math.round(clamp(total, 0, 100)),
    isNew: deals === 0,
    badges: trustBadges(input),
    components,
    ratingAvg: ratingAverage(input.ratingCount, input.ratingSum),
  };
}

// ── Response time shown to buyers ─────────────────────────────────────────

/** How fast a seller usually replies, as shown on the seller card. */
export const RESPONSE_TIME_BUCKETS = ['within_hour', 'within_day', 'slower'] as const;
export type ResponseTimeBucket = (typeof RESPONSE_TIME_BUCKETS)[number];

/** The bucket of a median first reply (null: fewer than 3 replied chats). */
export function responseTimeBucket(
  medianResponseSeconds: number | null,
  respondedConversations: number,
): ResponseTimeBucket | null {
  if (
    medianResponseSeconds === null ||
    count(respondedConversations) < RESPONSE_MIN_CONVERSATIONS
  ) {
    return null;
  }
  if (medianResponseSeconds <= 3600) return 'within_hour';
  if (medianResponseSeconds <= 24 * 3600) return 'within_day';
  return 'slower';
}

// ── "How to improve" hints (own account only) ─────────────────────────────

/** What a user can do to raise their score, in display order. */
export const TRUST_HINTS = [
  'verify_phone',
  'verify_email',
  'set_up_secure_pay',
  'complete_deals',
  'get_good_reviews',
  'reply_faster',
] as const;
export type TrustHint = (typeof TRUST_HINTS)[number];

/** The hints that apply to a user's points (parts not at their maximum that they can change). */
export function trustHints(components: TrustComponents): TrustHint[] {
  const applies: Record<TrustHint, boolean> = {
    verify_phone: components.phoneVerified < PHONE_VERIFIED_POINTS,
    verify_email: components.emailVerified < EMAIL_VERIFIED_POINTS,
    set_up_secure_pay: components.idVerified < ID_VERIFIED_POINTS,
    complete_deals: components.deals < DEALS_MAX_POINTS,
    // Below what a 4.5 average over many reviews gives.
    get_good_reviews: components.ratings < (RATING_MAX_POINTS * (TOP_RATED_MIN_AVERAGE - 1)) / 4,
    reply_faster: components.responseTime < RESPONSE_MAX_POINTS,
  };
  return TRUST_HINTS.filter((hint) => applies[hint]);
}

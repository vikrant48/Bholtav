import { z } from 'zod';
import type { BannedTermMatch } from './moderation-text.js';

/*
 * Moderation + anti-fraud rules (Step 19). Pure functions shared by the API (new-account limits)
 * and the worker (automatic listing review). The caller passes `now` (the database clock on the
 * server) and the settings (`moderation_settings`, cached ≤ 60 s).
 *
 * Outcomes of the automatic review (user decision):
 * - CLEAR violations are rejected automatically, with a category-level reason the seller sees
 *   (`SELLER_MODERATION_REASONS`): a banned term of severity `block`, or explicit images with a
 *   confidence ≥ `nsfwRejectConfidence`. The seller can edit and publish again.
 * - UNCERTAIN cases stay in `pending_review` and open a moderation case: a banned term of severity
 *   `review`, images with a confidence ≥ `nsfwReviewConfidence`, an image check that failed (or is
 *   missing where it is required), a photo used on another account's listing, a price far below
 *   the market, a burst of listings from a new account, or a listing hidden by reports.
 * - Everything else is approved.
 *
 * Reasons with `detail` are for moderators only: sellers never see the matched word, the detection
 * scores or the other listing.
 */

const DAY_MS = 86_400_000;

// ── Settings ────────────────────────────────────────────────────────────────

/** The fields of `ModerationSettings` (also used by the admin panel's strict update schema). */
export const moderationSettingsShape = {
  /** Accounts younger than this many days get the new-account limits (0: none). */
  newAccountDays: z.number().int().min(0).max(90),
  /** Listings a new account may publish per 24 hours. */
  newAccountMaxListingsPerDay: z.number().int().min(1).max(1000),
  /** Active (or reserved) listings a new account may have. */
  newAccountMaxActiveListings: z.number().int().min(1).max(10_000),
  /** A new account's listing goes to review once this many were published in the last 24 h. */
  newAccountBurstReviewAfter: z.number().int().min(0).max(1000),
  /** New chats a new account may start per 24 hours. */
  newAccountMaxConversationsPerDay: z.number().int().min(1).max(10_000),
  /** New offer negotiations a new account may start per 24 hours. */
  newAccountMaxNegotiationsPerDay: z.number().int().min(1).max(10_000),
  /** Distinct accounts with open reports that hide an active listing (until a moderator acts). */
  reportAutoHideThreshold: z.number().int().min(1).max(1000),
  /** Review when the asking price is below this share (basis points) of the market median. */
  priceBelowMarketRatioBps: z.number().int().min(0).max(10_000),
  /** Comparable active listings needed before the market median is trusted. */
  priceMarketMinSamples: z.number().int().min(1).max(10_000),
  /** Explicit-content confidence (0–100) that rejects a listing automatically. */
  nsfwRejectConfidence: z.number().int().min(1).max(100),
  /** Explicit-content confidence (0–100) that sends a listing to a moderator. */
  nsfwReviewConfidence: z.number().int().min(1).max(100),
  /** Largest Hamming distance between two perceptual hashes that counts as the same photo. */
  duplicateImageMaxDistance: z.number().int().min(0).max(32),
};

/** The review threshold cannot be above the reject threshold. */
export function isModerationSettingsConsistent(value: {
  readonly nsfwReviewConfidence: number;
  readonly nsfwRejectConfidence: number;
}): boolean {
  return value.nsfwReviewConfidence <= value.nsfwRejectConfidence;
}

/** The configurable moderation numbers (`moderation_settings`, edited in the admin panel). */
export const moderationSettingsSchema = z
  .object(moderationSettingsShape)
  .refine(isModerationSettingsConsistent, { path: ['nsfwReviewConfidence'] })
  .meta({ id: 'ModerationSettings' });
export type ModerationSettings = z.output<typeof moderationSettingsSchema>;

/** The defaults (also the migration's default row; user decision for the new-account limits). */
export const DEFAULT_MODERATION_SETTINGS: ModerationSettings = Object.freeze({
  newAccountDays: 7,
  newAccountMaxListingsPerDay: 5,
  newAccountMaxActiveListings: 10,
  newAccountBurstReviewAfter: 2,
  newAccountMaxConversationsPerDay: 10,
  newAccountMaxNegotiationsPerDay: 10,
  reportAutoHideThreshold: 3,
  priceBelowMarketRatioBps: 3500,
  priceMarketMinSamples: 10,
  nsfwRejectConfidence: 90,
  nsfwReviewConfidence: 60,
  duplicateImageMaxDistance: 4,
});

// ── Reason codes ────────────────────────────────────────────────────────────

/** Why a listing or user is in the moderation queue (moderators only). */
export const MODERATION_REASON_CODES = [
  /** A banned term of severity `block` (detail: the term ID). */
  'banned_term_block',
  /** A banned term of severity `review` (detail: the term ID). */
  'banned_term_review',
  /** Explicit images at or above the reject confidence (detail: media ID and confidence). */
  'nsfw_explicit',
  /** Possibly explicit images (detail: media ID and confidence). */
  'nsfw_suspected',
  /** The image check failed for a photo (provider error). */
  'image_check_failed',
  /** The image check is required but did not run (no provider configured). */
  'image_check_missing',
  /** A photo was still being checked when the review ran out of retries. */
  'image_check_incomplete',
  /** A photo is (nearly) the same as one on another account's listing (detail: that listing). */
  'duplicate_image',
  /** The asking price is far below comparable listings (detail: asking and median price). */
  'price_below_market',
  /** A new account published many listings in a short time. */
  'new_account_burst',
  /** Hidden after reports from several accounts. */
  'reported',
  /** Reports about a user (user report cases). */
  'user_reported',
] as const;
export type ModerationReasonCode = (typeof MODERATION_REASON_CODES)[number];

/** One reason of a moderation decision or case. `detail` is internal (moderators only). */
export interface ModerationReason {
  readonly code: ModerationReasonCode;
  readonly detail?: string;
}

export const moderationReasonSchema = z
  .object({
    code: z.enum(MODERATION_REASON_CODES),
    /** Internal detail for moderators (a term ID, a confidence, another listing). */
    detail: z.string().max(500).optional(),
  })
  .meta({ id: 'ModerationReason' });

/**
 * The reasons a seller sees when a listing is rejected or removed by moderation (stored in
 * `listings.rejection_reason`; clients translate them, with what to change). Category level only:
 * never the matched word or the detection scores.
 */
export const SELLER_MODERATION_REASONS = [
  'moderation.prohibited_item',
  'moderation.inappropriate_image',
  'moderation.duplicate',
  'moderation.misleading',
  'moderation.wrong_category',
  'moderation.scam',
  'moderation.offensive',
  'moderation.reported',
  'moderation.other',
] as const;
export type SellerModerationReason = (typeof SELLER_MODERATION_REASONS)[number];

/** Tells whether a stored `rejection_reason` is one of the moderation reasons. */
export function isSellerModerationReason(value: string): value is SellerModerationReason {
  return (SELLER_MODERATION_REASONS as readonly string[]).includes(value);
}

/** Error codes of moderation (new-account limits, moderator actions). Clients translate them. */
export const ModerationErrorCode = {
  /** A new account published the most listings allowed per day (`retryAt` in the error). */
  NewAccountListingLimit: 'moderation.new_account_listing_limit',
  /** A new account has the most active listings allowed (`retryAt` in the error). */
  NewAccountActiveLimit: 'moderation.new_account_active_limit',
  /** A new account started the most chats allowed per day (`retryAt` in the error). */
  NewAccountChatLimit: 'moderation.new_account_chat_limit',
  /** A new account started the most offer negotiations allowed per day (`retryAt` in the error). */
  NewAccountOfferLimit: 'moderation.new_account_offer_limit',
  /** Moderators: no such moderation case. */
  CaseNotFound: 'moderation.case_not_found',
  /** Moderators: the case is already resolved. */
  CaseResolved: 'moderation.case_resolved',
  /** Moderators: the action does not fit the case or the listing's current status. */
  ActionNotAllowed: 'moderation.action_not_allowed',
} as const;
export type ModerationErrorCode = (typeof ModerationErrorCode)[keyof typeof ModerationErrorCode];

// ── Automatic listing review ────────────────────────────────────────────────

/** State of a photo's image check (`media.moderation_status`). */
export const IMAGE_MODERATION_STATUSES = ['pending', 'checked', 'skipped', 'failed'] as const;
export type ImageModerationStatus = (typeof IMAGE_MODERATION_STATUSES)[number];

/** Everything the automatic review found about one listing revision. */
export interface ListingModerationSignals {
  /** Banned terms in the title, description and text detail values. */
  readonly bannedTerms: readonly BannedTermMatch[];
  /** One entry per photo. `nsfwConfidence`: 0–100, null when not checked. */
  readonly images: readonly {
    readonly mediaId?: string;
    readonly nsfwConfidence: number | null;
    readonly status: ImageModerationStatus;
  }[];
  /** Photos close to a photo of another account's listing (already within the distance setting). */
  readonly duplicates: readonly {
    readonly mediaId: string;
    readonly otherListingId: string;
    readonly distance: number;
  }[];
  /** The asking price and the median of comparable active listings (null: unknown/skipped). */
  readonly price: {
    readonly askingPaise: number;
    readonly medianPaise: number | null;
    readonly samples: number;
  };
  /**
   * `isNew`: the seller's account is younger than `newAccountDays`. `listingsLast24h`: the seller's
   * OTHER listings published (sent to review) in the last 24 hours.
   */
  readonly newAccount: { readonly isNew: boolean; readonly listingsLast24h: number };
  /** The listing is hidden because several accounts reported it. */
  readonly reportedAutoHide: boolean;
  /** Image checks are required (production): a skipped check sends the listing to review. */
  readonly providerRequired: boolean;
}

export const LISTING_MODERATION_OUTCOMES = ['approve', 'review', 'reject'] as const;
export type ListingModerationOutcome = (typeof LISTING_MODERATION_OUTCOMES)[number];

export interface ListingModerationDecision {
  readonly outcome: ListingModerationOutcome;
  /** Every reason found, for the case / audit log (moderators only). */
  readonly reasons: readonly ModerationReason[];
  /** What the seller sees when rejected (null otherwise). */
  readonly sellerReason: SellerModerationReason | null;
}

type DecisionSettings = Pick<
  ModerationSettings,
  | 'nsfwRejectConfidence'
  | 'nsfwReviewConfidence'
  | 'priceBelowMarketRatioBps'
  | 'priceMarketMinSamples'
  | 'newAccountBurstReviewAfter'
  | 'duplicateImageMaxDistance'
>;

/** Tells whether `askingPaise` is far below the market (enough samples, below the ratio). */
export function isPriceFarBelowMarket(
  price: ListingModerationSignals['price'],
  settings: Pick<ModerationSettings, 'priceBelowMarketRatioBps' | 'priceMarketMinSamples'>,
): boolean {
  if (price.medianPaise === null || price.medianPaise <= 0) return false;
  if (price.samples < settings.priceMarketMinSamples) return false;
  return price.askingPaise * 10_000 < price.medianPaise * settings.priceBelowMarketRatioBps;
}

/**
 * Decides the outcome of the automatic review of one listing revision: `reject` for clear
 * violations (with the seller-facing reason of the first one), `review` for uncertain cases,
 * `approve` otherwise.
 */
export function decideListingModeration(
  signals: ListingModerationSignals,
  settings: DecisionSettings,
): ListingModerationDecision {
  const rejectReasons: ModerationReason[] = [];
  const reviewReasons: ModerationReason[] = [];
  let sellerReason: SellerModerationReason | null = null;

  for (const match of signals.bannedTerms) {
    if (match.severity === 'block') {
      rejectReasons.push({
        code: 'banned_term_block',
        detail: `${match.category}:${match.termId}`,
      });
      sellerReason ??= 'moderation.prohibited_item';
    } else {
      reviewReasons.push({
        code: 'banned_term_review',
        detail: `${match.category}:${match.termId}`,
      });
    }
  }

  for (const image of signals.images) {
    const media = image.mediaId ?? 'photo';
    switch (image.status) {
      case 'checked': {
        const confidence = image.nsfwConfidence ?? 0;
        if (confidence >= settings.nsfwRejectConfidence) {
          rejectReasons.push({ code: 'nsfw_explicit', detail: `${media}:${String(confidence)}` });
          sellerReason ??= 'moderation.inappropriate_image';
        } else if (confidence >= settings.nsfwReviewConfidence) {
          reviewReasons.push({ code: 'nsfw_suspected', detail: `${media}:${String(confidence)}` });
        }
        break;
      }
      case 'failed':
        reviewReasons.push({ code: 'image_check_failed', detail: media });
        break;
      case 'pending':
        reviewReasons.push({ code: 'image_check_incomplete', detail: media });
        break;
      case 'skipped':
        if (signals.providerRequired) {
          reviewReasons.push({ code: 'image_check_missing', detail: media });
        }
        break;
    }
  }

  for (const duplicate of signals.duplicates) {
    if (duplicate.distance <= settings.duplicateImageMaxDistance) {
      reviewReasons.push({
        code: 'duplicate_image',
        detail: `${duplicate.mediaId}:${duplicate.otherListingId}:${String(duplicate.distance)}`,
      });
    }
  }

  if (isPriceFarBelowMarket(signals.price, settings)) {
    reviewReasons.push({
      code: 'price_below_market',
      detail: `${String(signals.price.askingPaise)}/${String(signals.price.medianPaise)}:${String(signals.price.samples)}`,
    });
  }

  if (
    signals.newAccount.isNew &&
    signals.newAccount.listingsLast24h >= settings.newAccountBurstReviewAfter
  ) {
    reviewReasons.push({
      code: 'new_account_burst',
      detail: String(signals.newAccount.listingsLast24h),
    });
  }

  if (signals.reportedAutoHide) reviewReasons.push({ code: 'reported' });

  if (rejectReasons.length > 0) {
    return {
      outcome: 'reject',
      reasons: [...rejectReasons, ...reviewReasons],
      sellerReason: sellerReason ?? 'moderation.other',
    };
  }
  if (reviewReasons.length > 0) {
    return { outcome: 'review', reasons: reviewReasons, sellerReason: null };
  }
  return { outcome: 'approve', reasons: [], sellerReason: null };
}

// ── Perceptual hashes ───────────────────────────────────────────────────────

const MASK_64 = (1n << 64n) - 1n;

/** Number of differing bits between two 64-bit hashes (signed or unsigned bigints). */
export function hammingDistance64(a: bigint, b: bigint): number {
  let value = BigInt.asUintN(64, a ^ b) & MASK_64;
  let count = 0;
  while (value !== 0n) {
    value &= value - 1n;
    count += 1;
  }
  return count;
}

/** An unsigned 64-bit hash as PostgreSQL `bigint` stores it (two's complement, signed). */
export function phashToSigned(hash: bigint): bigint {
  return BigInt.asIntN(64, hash);
}

/**
 * The four 16-bit parts of a hash, high to low: the `media.phash_part0..3` columns. Two hashes
 * within Hamming distance 3 share at least one part (multi-index hashing candidates).
 */
export function phashParts(hash: bigint): readonly [number, number, number, number] {
  const unsigned = BigInt.asUintN(64, hash);
  const part = (shift: bigint): number => Number((unsigned >> shift) & 0xffffn);
  return [part(48n), part(32n), part(16n), part(0n)];
}

// ── New accounts ────────────────────────────────────────────────────────────

/** Tells whether an account is new (younger than `newAccountDays`). */
export function isNewAccount(
  createdAt: Date,
  now: Date,
  settings: Pick<ModerationSettings, 'newAccountDays'>,
): boolean {
  return now.getTime() - createdAt.getTime() < settings.newAccountDays * DAY_MS;
}

/** When an account stops being new. */
export function newAccountEndsAt(
  createdAt: Date,
  settings: Pick<ModerationSettings, 'newAccountDays'>,
): Date {
  return new Date(createdAt.getTime() + settings.newAccountDays * DAY_MS);
}

/** What a new-account limit applies to: publishing a listing, starting a chat or a negotiation. */
export const NEW_ACCOUNT_LIMIT_KINDS = ['listing', 'conversation', 'negotiation'] as const;
export type NewAccountLimitKind = (typeof NEW_ACCOUNT_LIMIT_KINDS)[number];

/** The caller's recent activity of one kind (counted by the API). */
export interface NewAccountActivity {
  readonly accountCreatedAt: Date;
  readonly now: Date;
  /** Actions of this kind in the last 24 hours (rolling window), before this one. */
  readonly last24h: number;
  /** The oldest of them (null when none). */
  readonly oldestLast24hAt: Date | null;
  /** Listings only: the seller's active and reserved listings now. */
  readonly activeListings?: number;
}

export type NewAccountLimitResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: ModerationErrorCode;
      /** When the action is possible again (a slot frees up or the account stops being new). */
      readonly retryAt: Date;
    };

interface DailyLimit {
  readonly setting:
    | 'newAccountMaxListingsPerDay'
    | 'newAccountMaxConversationsPerDay'
    | 'newAccountMaxNegotiationsPerDay';
  readonly code: ModerationErrorCode;
}

const DAILY_LIMIT: Readonly<Record<NewAccountLimitKind, DailyLimit>> = {
  listing: {
    setting: 'newAccountMaxListingsPerDay',
    code: ModerationErrorCode.NewAccountListingLimit,
  },
  conversation: {
    setting: 'newAccountMaxConversationsPerDay',
    code: ModerationErrorCode.NewAccountChatLimit,
  },
  negotiation: {
    setting: 'newAccountMaxNegotiationsPerDay',
    code: ModerationErrorCode.NewAccountOfferLimit,
  },
};

/**
 * Checks the new-account limits (user decision: first 7 days) for one more action of `kind`.
 * Accounts that are not new always pass.
 */
export function newAccountLimitCheck(
  kind: NewAccountLimitKind,
  activity: NewAccountActivity,
  settings: ModerationSettings,
): NewAccountLimitResult {
  if (!isNewAccount(activity.accountCreatedAt, activity.now, settings)) return { ok: true };
  const endsAt = newAccountEndsAt(activity.accountCreatedAt, settings);
  const earliest = (date: Date): Date => (date.getTime() < endsAt.getTime() ? date : endsAt);

  if (
    kind === 'listing' &&
    activity.activeListings !== undefined &&
    activity.activeListings >= settings.newAccountMaxActiveListings
  ) {
    return { ok: false, code: ModerationErrorCode.NewAccountActiveLimit, retryAt: endsAt };
  }
  const limit = DAILY_LIMIT[kind];
  if (activity.last24h >= settings[limit.setting]) {
    const freesAt =
      activity.oldestLast24hAt === null
        ? new Date(activity.now.getTime() + DAY_MS)
        : new Date(activity.oldestLast24hAt.getTime() + DAY_MS);
    return { ok: false, code: limit.code, retryAt: earliest(freesAt) };
  }
  return { ok: true };
}

// ── The seller's view ───────────────────────────────────────────────────────

/** What "My listings" shows about moderation. */
export const LISTING_MODERATION_STATES = ['under_review', 'rejected', 'removed'] as const;
export type ListingModerationState = (typeof LISTING_MODERATION_STATES)[number];

export const listingModerationSchema = z
  .object({
    /** `under_review`: waiting for checks or a moderator (hidden from buyers). Null otherwise. */
    state: z.enum(LISTING_MODERATION_STATES).nullable(),
    /** Rejected / removed: the reason code to translate (`moderation.*` or `listing.rejected.*`). */
    reason: z.string().nullable(),
  })
  .meta({ id: 'ListingModeration' });
export type ListingModeration = z.output<typeof listingModerationSchema>;

/** The moderation part of the seller's view of a listing, from its status and stored reason. */
export function listingModerationView(
  status: string,
  rejectionReason: string | null,
): ListingModeration {
  switch (status) {
    case 'pending_review':
      return { state: 'under_review', reason: null };
    case 'rejected':
      return { state: 'rejected', reason: rejectionReason };
    case 'removed':
      return { state: 'removed', reason: rejectionReason };
    default:
      return { state: null, reason: null };
  }
}

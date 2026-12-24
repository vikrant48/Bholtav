import { z } from 'zod';
import {
  RESPONSE_TIME_BUCKETS,
  responseTimeBucket,
  TRUST_BADGES,
  TRUST_HINTS,
  type TrustBadge,
  trustComponentsSchema,
} from './trust-score.js';

/*
 * Trust Score as the API shows it (Step 18): on the seller card of a listing, on public profiles
 * and (with the points per part) on the user's own account.
 *
 * Public views never contain a phone number, email address, exact location or the points per part.
 */

const timestampSchema = z.iso.datetime({ offset: true });

/** Error codes of the public profile endpoints. Clients translate them. */
export const UserProfileErrorCode = {
  /** No such user, or the account is deleted or suspended. */
  NotFound: 'user.not_found',
} as const;
export type UserProfileErrorCode = (typeof UserProfileErrorCode)[keyof typeof UserProfileErrorCode];

/** A user's trust as everyone sees it (seller card, profile). */
export const trustSummarySchema = z
  .object({
    /** 0–100; null while the user is new (no completed deal yet: show "New"). */
    score: z.number().int().min(0).max(100).nullable(),
    isNew: z.boolean(),
    badges: z.array(z.enum(TRUST_BADGES)),
    /** Average of the visible reviews received (null without reviews). */
    ratingAvg: z.number().min(1).max(5).nullable(),
    ratingCount: z.number().int().nonnegative(),
    completedSales: z.number().int().nonnegative(),
    /** How fast the user usually replies as a seller (null: not enough chats yet). */
    responseTime: z.enum(RESPONSE_TIME_BUCKETS).nullable(),
  })
  .meta({ id: 'TrustSummary' });
export type TrustSummary = z.output<typeof trustSummarySchema>;

/** What a stored `user_trust` row holds (the fields `toTrustSummary` needs). */
export interface StoredTrust {
  readonly score: number;
  readonly isNew: boolean;
  readonly badges: readonly string[];
  readonly ratingAvg: number | null;
  readonly ratingCount: number;
  readonly completedSales: number;
  readonly medianResponseSeconds: number | null;
  readonly respondedConversations: number;
}

function knownBadges(badges: readonly string[]): TrustBadge[] {
  return TRUST_BADGES.filter((badge) => badges.includes(badge));
}

/** The public summary of a stored Trust Score (the score is hidden while the user is new). */
export function toTrustSummary(trust: StoredTrust): TrustSummary {
  return {
    score: trust.isNew ? null : trust.score,
    isNew: trust.isNew,
    badges: knownBadges(trust.badges),
    ratingAvg: trust.ratingAvg,
    ratingCount: trust.ratingCount,
    completedSales: trust.completedSales,
    responseTime: responseTimeBucket(trust.medianResponseSeconds, trust.respondedConversations),
  };
}

/**
 * The summary of a user whose score the worker has not computed yet: new, no score, and only the
 * badges known without the worker.
 */
export function provisionalTrustSummary(known: {
  readonly phoneVerified: boolean;
  readonly idVerified?: boolean;
}): TrustSummary {
  const badges: TrustBadge[] = ['new'];
  if (known.phoneVerified) badges.push('phone_verified');
  if (known.idVerified === true) badges.push('id_verified');
  return {
    score: null,
    isNew: true,
    badges,
    ratingAvg: null,
    ratingCount: 0,
    completedSales: 0,
    responseTime: null,
  };
}

/**
 * GET /v1/users/{id}/profile (public): a user's public profile. Never the phone number, email
 * address or a location (only the locality text the user chose for their profile).
 */
export const publicProfileSchema = z
  .object({
    id: z.uuid(),
    displayName: z.string(),
    avatarUrl: z.url().nullable(),
    /** First day of the month the account was created (`YYYY-MM-01`): month precision only. */
    memberSince: z.iso.date(),
    /** The profile's locality / city text (never coordinates). */
    city: z.string().nullable(),
    trust: trustSummarySchema,
    activeListingsCount: z.number().int().nonnegative(),
  })
  .meta({ id: 'PublicProfile' });
export type PublicProfile = z.output<typeof publicProfileSchema>;

/** The month an account was created, as `YYYY-MM-01` (UTC): what profiles show. */
export function memberSinceMonth(createdAt: Date): string {
  const month = String(createdAt.getUTCMonth() + 1).padStart(2, '0');
  return `${String(createdAt.getUTCFullYear())}-${month}-01`;
}

/**
 * GET /v1/me/trust (owner only): the caller's summary, the score even while new, the points per
 * part and what would raise the score.
 */
export const myTrustSchema = z
  .object({
    summary: trustSummarySchema,
    /** 0–100, also while new (null until the worker has computed it). */
    score: z.number().int().min(0).max(100).nullable(),
    components: trustComponentsSchema.nullable(),
    hints: z.array(z.enum(TRUST_HINTS)),
    computedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'MyTrust' });
export type MyTrust = z.output<typeof myTrustSchema>;

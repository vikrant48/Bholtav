import {
  ACCOUNT_AGE_MAX_POINTS,
  DEALS_MAX_POINTS,
  EMAIL_VERIFIED_POINTS,
  ID_VERIFIED_POINTS,
  PHONE_VERIFIED_POINTS,
  RATING_MAX_POINTS,
  RESPONSE_MAX_POINTS,
  type SupportedLanguage,
  type TrustBadge,
  type TrustComponents,
  type TrustSummary,
} from '@bholtav/validation';
import type { I18n } from '@/lib/i18n/i18n-context';
import { localeOf } from '@/lib/sell/format';

type T = I18n['t'];

/*
 * Texts of the Trust Score, badges and ratings (seller card, profile, own account). The API sends
 * codes and numbers only; every sentence comes from the catalogs.
 */

/** The badges shown as chips: "New" is shown in place of the score, not as a chip. */
export function badgeChips(summary: TrustSummary): TrustBadge[] {
  return summary.badges.filter((badge) => badge !== 'new');
}

/** A rating average with one decimal in the UI language ("4.7"). */
export function ratingValue(average: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(localeOf(language), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);
}

/** "4.7 ★ (12)", or "No ratings yet". */
export function ratingText(summary: TrustSummary, t: T, language: SupportedLanguage): string {
  if (summary.ratingAvg === null || summary.ratingCount === 0) return t('trust.no_ratings');
  return t('trust.rating', {
    rating: ratingValue(summary.ratingAvg, language),
    count: summary.ratingCount,
  });
}

/** "12 sold" / "1 sold". */
export function completedSalesText(count: number, t: T): string {
  return count === 1 ? t('trust.completed_sales_one') : t('trust.completed_sales', { count });
}

/** "12 reviews" / "1 review". */
export function reviewCountText(count: number, t: T): string {
  return count === 1 ? t('reviews.count_one') : t('reviews.count', { count });
}

/** "Usually replies within an hour", or null without enough chats. */
export function responseTimeText(summary: TrustSummary, t: T): string | null {
  return summary.responseTime === null ? null : t(`trust.response_time.${summary.responseTime}`);
}

/** One part of the score on the own account screen. */
export interface TrustComponentRow {
  key: keyof TrustComponents;
  points: number;
  /** Null for the reports penalty (it only takes points away). */
  max: number | null;
}

const COMPONENT_MAX: Readonly<Record<keyof TrustComponents, number | null>> = {
  phoneVerified: PHONE_VERIFIED_POINTS,
  emailVerified: EMAIL_VERIFIED_POINTS,
  idVerified: ID_VERIFIED_POINTS,
  ratings: RATING_MAX_POINTS,
  deals: DEALS_MAX_POINTS,
  responseTime: RESPONSE_MAX_POINTS,
  accountAge: ACCOUNT_AGE_MAX_POINTS,
  reportsPenalty: null,
};

/** The points per part, in display order; the reports penalty only when it applies. */
export function trustComponentRows(components: TrustComponents): TrustComponentRow[] {
  const keys = Object.keys(COMPONENT_MAX) as (keyof TrustComponents)[];
  return keys
    .map((key) => ({ key, points: Math.round(components[key]), max: COMPONENT_MAX[key] }))
    .filter((row) => row.key !== 'reportsPenalty' || row.points < 0);
}

/** Whole days left until `deadline` (at least 1 while it has not passed). */
export function daysLeft(deadline: string, now: number): number {
  return Math.max(1, Math.ceil((Date.parse(deadline) - now) / 86_400_000));
}

import {
  createReviewSchema,
  MAX_RATING,
  MIN_RATING,
  reviewCommentError,
  type CreateReviewRequest,
  type ReviewerRole,
  type SupportedLanguage,
  type TrustBadge,
  type TrustComponents,
  type TrustSummary,
} from '@bholtav/validation';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { intlLocale } from '@/lib/sell/format';
import { firstError } from '@/lib/validation';

/*
 * Reviews + Trust Score on the website (Step 18): texts and small pure rules for the seller card,
 * the public profile, the order screen's review form and the own Trust Score. The server decides
 * every rule again (who may rate, the window, double-blind visibility).
 */

type Translate = I18nContextValue['t'];

/** `/u/<user id>`: a user's public profile. */
export function publicProfilePath(userId: string): string {
  return `/u/${encodeURIComponent(userId)}`;
}

/** The star values of the review form, 1 to 5. */
export const RATING_VALUES: readonly number[] = Array.from(
  { length: MAX_RATING - MIN_RATING + 1 },
  (_, index) => MIN_RATING + index,
);

/** The label of one star value (`Very bad` … `Excellent`). */
export function starLabelKey(value: number): AppMessageKey {
  switch (value) {
    case 1:
      return 'review.form.star.1';
    case 2:
      return 'review.form.star.2';
    case 3:
      return 'review.form.star.3';
    case 4:
      return 'review.form.star.4';
    default:
      return 'review.form.star.5';
  }
}

/** `★★★★☆` for a rating, rounded to whole stars (screen readers get the number separately). */
export function starsText(rating: number): string {
  const full = Math.max(0, Math.min(MAX_RATING, Math.round(rating)));
  return '★'.repeat(full) + '☆'.repeat(MAX_RATING - full);
}

/** `4.6` (one decimal, in the UI language). */
export function ratingAverageText(average: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(intlLocale(language), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);
}

/** `January 2026` for a `YYYY-MM-01` (month precision, read as UTC so no time zone shifts it). */
export function memberSinceText(memberSince: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(language), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(memberSince));
}

/** `24 Dec 2026` for a review date or a deadline. */
export function reviewDateText(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(language), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

/** The badges shown as chips: "New" is shown in place of the score, not as a chip. */
export function chipBadges(trust: Pick<TrustSummary, 'badges'>): TrustBadge[] {
  return trust.badges.filter((badge) => badge !== 'new');
}

export function badgeLabelKey(badge: TrustBadge): AppMessageKey {
  return `trust.badge.${badge}`;
}

export function badgeHelpKey(badge: TrustBadge): AppMessageKey {
  return `trust.badge.${badge}.help`;
}

/** The Trust Score as text: `82/100`, or `New` while the user has no completed deal. */
export function trustScoreText(trust: Pick<TrustSummary, 'score' | 'isNew'>, t: Translate): string {
  if (trust.isNew || trust.score === null) return t('trust.new');
  return t('trust.score.value', { score: trust.score });
}

/** `4.6 ★ (12)` or `No ratings yet`. */
export function ratingSummaryText(
  trust: Pick<TrustSummary, 'ratingAvg' | 'ratingCount'>,
  t: Translate,
  language: SupportedLanguage,
): string {
  if (trust.ratingAvg === null || trust.ratingCount === 0) return t('trust.no_ratings');
  return t('trust.rating', {
    rating: ratingAverageText(trust.ratingAvg, language),
    count: trust.ratingCount,
  });
}

/** `12 sold` / `1 sold`. */
export function completedSalesText(count: number, t: Translate): string {
  return count === 1 ? t('trust.completed_sales_one') : t('trust.completed_sales', { count });
}

/** `12 reviews` / `1 review`. */
export function reviewCountText(count: number, t: Translate): string {
  return count === 1 ? t('reviews.count_one') : t('reviews.count', { count });
}

export function reviewerRoleKey(role: ReviewerRole): AppMessageKey {
  return role === 'buyer' ? 'review.by_role.buyer' : 'review.by_role.seller';
}

// ── Own Trust Score: points per part ─────────────────────────────────────────

/** The parts of the score in display order, with their maximum points (the penalty has none). */
export const TRUST_COMPONENT_ORDER: readonly (keyof TrustComponents)[] = [
  'phoneVerified',
  'emailVerified',
  'idVerified',
  'ratings',
  'deals',
  'responseTime',
  'accountAge',
  'reportsPenalty',
];

export function componentLabelKey(component: keyof TrustComponents): AppMessageKey {
  return `trust.component.${component}`;
}

/** Points rounded to one decimal (`12.5`, `-10`). */
export function pointsText(points: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(intlLocale(language), { maximumFractionDigits: 1 }).format(points);
}

// ── Review form ──────────────────────────────────────────────────────────────

export type ReviewFormResult =
  { ok: true; body: CreateReviewRequest } | { ok: false; field: 'rating' | 'comment'; key: string };

/**
 * Checks the review form with the shared schema before sending (the server checks again). An empty
 * comment is left out; a comment with a phone number, UPI ID or email address is refused, because
 * comments are public.
 */
export function validateReviewForm(rating: number | null, comment: string): ReviewFormResult {
  if (rating === null) return { ok: false, field: 'rating', key: 'review.form.rating_required' };
  const trimmed = comment.trim();
  const parsed = createReviewSchema.safeParse(
    trimmed === '' ? { rating } : { rating, comment: trimmed },
  );
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0] === 'comment' ? 'comment' : 'rating';
    return { ok: false, field, key: firstError(parsed.error) };
  }
  const blocked = reviewCommentError(parsed.data.comment);
  if (blocked !== null) return { ok: false, field: 'comment', key: blocked };
  return { ok: true, body: parsed.data };
}

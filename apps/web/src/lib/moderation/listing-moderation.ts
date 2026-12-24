import { isSellerModerationReason } from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';

/** A rejection / removal reason as the seller reads it: the reason and what to change. */
export interface ModerationReasonText {
  reason: string;
  /** What to change (moderation reasons only; the Step 8 basic checks have no extra text). */
  fix: string | null;
}

/**
 * Texts for a stored rejection reason: a category-level `moderation.*` code (never the matched
 * word or detection scores) with its "what to change" text, or a `listing.rejected.*` code from
 * the basic checks.
 */
export function moderationReasonText(
  code: string,
  t: I18nContextValue['t'],
  translateCode: I18nContextValue['translateCode'],
): ModerationReasonText {
  if (isSellerModerationReason(code)) return { reason: t(code), fix: t(`${code}.fix`) };
  return { reason: translateCode(code, 'moderation.other'), fix: null };
}

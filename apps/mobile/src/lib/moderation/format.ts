import type { ListingModeration } from '@bholtav/validation';
import type { I18n } from '@/lib/i18n/i18n-context';

/** What the seller sees about moderation on a listing: a title line and an explanation. */
export interface ModerationNotice {
  tone: 'info' | 'error';
  /** "Under review", "Not approved: Prohibited item", "Removed: …". */
  title: string;
  /** What happens next, or what to change before publishing again. */
  body: string | null;
}

/**
 * The seller-facing notice for a listing's moderation state (Step 19), or null when there is
 * nothing to say. Reasons are category-level codes (`moderation.*`, `listing.rejected.*`); a
 * `moderation.*` code also has a `.fix` text saying what to change.
 */
export function moderationNotice(
  moderation: ListingModeration,
  i18n: Pick<I18n, 't' | 'translateCode' | 'known'>,
): ModerationNotice | null {
  const { t, translateCode, known } = i18n;
  const reason = moderation.reason;
  const reasonText = reason === null ? null : translateCode(reason);
  const fix = reason !== null && known(`${reason}.fix`) ? translateCode(`${reason}.fix`) : null;
  switch (moderation.state) {
    case 'under_review':
      return {
        tone: 'info',
        title: t('moderation.under_review.title'),
        body: t('moderation.under_review.body'),
      };
    case 'rejected':
      return {
        tone: 'error',
        title:
          reasonText === null
            ? t('moderation.rejected.title')
            : t('moderation.rejected.with_reason', { reason: reasonText }),
        body: fix,
      };
    case 'removed':
      return {
        tone: 'error',
        title:
          reasonText === null
            ? t('moderation.removed.title')
            : t('moderation.removed.with_reason', { reason: reasonText }),
        body: [t('moderation.removed.body'), t('moderation.contact_support')].join(' '),
      };
    case null:
      return null;
  }
}

'use client';

import type { ListingModeration } from '@bholtav/validation';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { moderationReasonText } from '@/lib/moderation/listing-moderation';
import styles from './Moderation.module.css';

export interface ListingModerationNoticeProps {
  moderation: ListingModeration;
}

/**
 * The seller's moderation state of a listing (Step 19): "Under review" with the usual time,
 * "Not approved: <reason>" with what to change (the card's Edit button resubmits), or "Removed".
 * Reasons are category-level codes only. Nothing when the listing is not under moderation.
 */
export function ListingModerationNotice({ moderation }: ListingModerationNoticeProps) {
  const { t, translateCode } = useI18n();
  switch (moderation.state) {
    case null:
      return null;
    case 'under_review':
      return (
        <div className={styles.notice}>
          <p className={styles.noticeTitle}>{t('moderation.under_review.title')}</p>
          <p className={styles.muted}>{t('moderation.under_review.body')}</p>
        </div>
      );
    case 'rejected': {
      const text =
        moderation.reason === null
          ? null
          : moderationReasonText(moderation.reason, t, translateCode);
      return (
        <div className={[styles.notice, styles.noticeDanger].join(' ')}>
          <p className={styles.noticeTitle}>
            {text === null
              ? t('moderation.rejected.title')
              : t('moderation.rejected.with_reason', { reason: text.reason })}
          </p>
          {text === null || text.fix === null ? null : <p className={styles.muted}>{text.fix}</p>}
          <p className={styles.muted}>{t('moderation.contact_support')}</p>
        </div>
      );
    }
    case 'removed': {
      const text =
        moderation.reason === null
          ? null
          : moderationReasonText(moderation.reason, t, translateCode);
      return (
        <div className={[styles.notice, styles.noticeDanger].join(' ')}>
          <p className={styles.noticeTitle}>
            {text === null
              ? t('moderation.removed.title')
              : t('moderation.removed.with_reason', { reason: text.reason })}
          </p>
          <p className={styles.muted}>{t('moderation.removed.body')}</p>
          <p className={styles.muted}>{t('moderation.contact_support')}</p>
        </div>
      );
    }
  }
}

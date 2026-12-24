import type { Review, SupportedLanguage } from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { reviewDateText, reviewerRoleKey, starsText } from '@/lib/trust/trust';
import styles from './Trust.module.css';

export interface ReviewItemProps {
  review: Review;
  t: I18nContextValue['t'];
  language: SupportedLanguage;
  /** Heading above the review (e.g. "Your review"); defaults to the reviewer's name. */
  title?: string;
}

/**
 * One review: stars (with the rating for screen readers), the reviewer's public name (or "Deleted
 * user"), the side they rated from, the date and the comment. No hooks (server or browser).
 */
export function ReviewItem({ review, t, language, title }: ReviewItemProps) {
  const name = review.reviewer.displayName ?? t('review.deleted_user');
  return (
    <article className={styles.review}>
      <div className={styles.reviewHeader}>
        <span className={styles.reviewer}>{title ?? name}</span>
        <time dateTime={review.createdAt} className={styles.muted}>
          {reviewDateText(review.createdAt, language)}
        </time>
      </div>
      <span
        className={styles.stars}
        role="img"
        aria-label={t('review.rating_a11y', { rating: review.rating })}
      >
        {starsText(review.rating)}
      </span>
      <span className={styles.muted}>{t(reviewerRoleKey(review.reviewerRole))}</span>
      {review.comment === null ? null : <p className={styles.comment}>{review.comment}</p>}
    </article>
  );
}

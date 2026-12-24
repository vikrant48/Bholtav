import type { Review } from '@bholtav/validation';
import { Text, View } from 'react-native';
import { monthYear } from '@/lib/buy/format';
import { useI18n } from '@/lib/i18n/i18n-context';

/** "★★★★☆" with an accessible "Rated 4 out of 5". */
export function Stars({ rating }: { rating: number }) {
  const { t } = useI18n();
  const filled = Math.max(0, Math.min(5, Math.round(rating)));
  return (
    <Text
      accessible
      accessibilityLabel={t('review.rating_a11y', { rating: filled })}
      className="text-base text-accent-text dark:text-accent-text-dark"
    >
      {'★'.repeat(filled)}
      <Text className="text-border-strong dark:text-border-strong-dark">
        {'☆'.repeat(5 - filled)}
      </Text>
    </Text>
  );
}

/**
 * One review: stars, the reviewer's public name (or "Deleted user") and side, month and the
 * comment. `title` replaces the reviewer line (e.g. "Your review" on the order screen).
 */
export function ReviewItem({ review, title }: { review: Review; title?: string }) {
  const { t, language } = useI18n();
  const name = review.reviewer.displayName ?? t('review.deleted_user');
  return (
    <View
      testID={`review-${review.id}`}
      className="gap-1 rounded-lg border border-border p-3 dark:border-border-dark"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text className="flex-1 text-sm font-semibold text-text dark:text-text-dark">
          {title ?? name}
        </Text>
        <Stars rating={review.rating} />
      </View>
      <Text className="text-xs text-text-muted dark:text-text-muted-dark">
        {[t(`review.by_role.${review.reviewerRole}`), monthYear(review.createdAt, language)].join(
          ' · ',
        )}
      </Text>
      {review.comment === null ? null : (
        <Text className="text-base text-text dark:text-text-dark">{review.comment}</Text>
      )}
    </View>
  );
}

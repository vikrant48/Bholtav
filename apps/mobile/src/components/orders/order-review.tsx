import type { Order } from '@bholtav/validation';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Notice } from '@/components/notice';
import { ReviewForm } from '@/components/reviews/review-form';
import { ReviewItem } from '@/components/reviews/review-item';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText } from '@/lib/offers/format';
import { useCreateReview } from '@/lib/orders/queries';

/**
 * The reviews part of a completed order (double-blind): the form while the viewer may rate
 * (`review` in `allowedActions`), then their own review with "hidden until both rate", and the
 * other side's review once it is visible.
 */
export function OrderReview({
  order,
  now,
  newKey,
}: {
  order: Order;
  now: number;
  /** A new unique key (UUID) per review: its `Idempotency-Key`. */
  newKey: () => string;
}) {
  const { t, language } = useI18n();
  const readError = useApiErrorReader();
  const create = useCreateReview(order.id, newKey);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const { review } = order;
  const otherName = order.otherUser.displayName;
  const name = otherName ?? t('review.deleted_user');
  const canReview = review.canReview && order.allowedActions.includes('review');

  if (order.status !== 'completed' || review.deadline === null) return null;
  const deadline = review.deadline;
  const windowOver = Date.parse(deadline) <= now;

  return (
    <View testID="order-review" className="gap-3">
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {t('reviews.title')}
      </Text>
      {sent ? <Notice tone="success" message={t('review.sent')} /> : null}
      {canReview ? (
        <ReviewForm
          otherName={otherName}
          deadline={deadline}
          now={now}
          submitting={create.isPending}
          error={error}
          onSubmit={(body) => {
            setError(null);
            create.mutate(body, {
              onSuccess: () => {
                setSent(true);
              },
              onError: (failure) => {
                setError(readError(failure).message);
              },
            });
          }}
        />
      ) : null}
      {review.mine === null ? null : (
        <ReviewItem review={review.mine} title={t('review.mine.title')} />
      )}
      {review.mine !== null && review.waitingForOther ? (
        <Notice
          tone="info"
          message={t('review.blind.waiting', { name, date: deadlineText(deadline, language) })}
        />
      ) : null}
      {review.theirs === null ? null : (
        <ReviewItem
          review={review.theirs}
          title={
            otherName === null
              ? t('review.theirs.title_generic')
              : t('review.theirs.title', { name: otherName })
          }
        />
      )}
      {review.theirs === null && review.mine === null && canReview ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('review.theirs.hidden')}
        </Text>
      ) : null}
      {!canReview && review.mine === null && windowOver ? (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('review.window_closed_info')}
        </Text>
      ) : null}
    </View>
  );
}

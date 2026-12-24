'use client';

import type { CreateReviewRequest, Order } from '@bholtav/validation';
import { useState } from 'react';
import { Notice } from '@/components/Notice';
import orderStyles from '@/components/orders/Orders.module.css';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { useIdempotencyKeys } from '@/lib/offers/use-offer-action';
import { createReview } from '@/lib/trust/trust-api';
import { reviewDateText } from '@/lib/trust/trust';
import { ReviewForm } from './ReviewForm';
import { ReviewItem } from './ReviewItem';

const DAY_MS = 86_400_000;

export interface OrderReviewSectionProps {
  order: Order;
  /** The current time (epoch ms, from `useNow`): days left to rate. */
  now: number;
  /** After the review was sent: read the order again (the other side's review may now show). */
  onReviewed: () => void;
}

/**
 * The ratings of a completed order on the order screen (double-blind). While the caller may rate
 * (`allowedActions` has `review`): the form, the deadline and why the review stays hidden. After
 * rating: their own review and "hidden until the other side rates". The other side's review shows
 * only once the server says it is visible.
 */
export function OrderReviewSection({ order, now, onReviewed }: OrderReviewSectionProps) {
  const { t, language } = useI18n();
  const { client } = useAuth();
  const keys = useIdempotencyKeys();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { review } = order;
  const canReview = order.allowedActions.includes('review') && review.canReview;
  if (!canReview && review.mine === null && review.theirs === null && review.deadline === null) {
    return null;
  }

  const otherName = order.otherUser.displayName;
  const deadline = review.deadline === null ? null : reviewDateText(review.deadline, language);
  const daysLeft =
    review.deadline === null
      ? 0
      : Math.max(1, Math.ceil((Date.parse(review.deadline) - now) / DAY_MS));

  const send = async (body: CreateReviewRequest) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await createReview(
      client,
      order.id,
      body,
      keys.keyFor(`${order.id}:review:${JSON.stringify(body)}`),
    );
    keys.settle(result.ok ? null : result.key);
    setBusy(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    onReviewed();
  };

  return (
    <section className={orderStyles.section} aria-labelledby="order-review">
      <h2 id="order-review" className={orderStyles.sectionTitle}>
        {canReview
          ? otherName === null
            ? t('review.form.title_generic')
            : t('review.form.title', { name: otherName })
          : t('reviews.title')}
      </h2>

      {canReview ? (
        <>
          {deadline === null ? null : (
            <p className={orderStyles.methodTitle}>
              {t('review.form.deadline', { date: deadline })}
            </p>
          )}
          <p className={orderStyles.muted}>
            {t('review.blind.explanation', {
              name: otherName ?? t('chat.deleted_user'),
              days: daysLeft,
            })}
          </p>
          <ReviewForm
            busy={busy}
            error={error}
            onSubmit={(body) => {
              void send(body);
            }}
          />
        </>
      ) : null}

      {review.mine === null ? null : (
        <ReviewItem review={review.mine} t={t} language={language} title={t('review.mine.title')} />
      )}
      {review.waitingForOther ? (
        <Notice>
          {t('review.blind.waiting', {
            name: otherName ?? t('chat.deleted_user'),
            date: deadline ?? '',
          })}
        </Notice>
      ) : null}

      {review.theirs === null ? null : (
        <ReviewItem
          review={review.theirs}
          t={t}
          language={language}
          title={
            otherName === null
              ? t('review.theirs.title_generic')
              : t('review.theirs.title', { name: otherName })
          }
        />
      )}
      {review.theirs === null && (canReview || review.waitingForOther) ? (
        <p className={orderStyles.muted}>{t('review.theirs.hidden')}</p>
      ) : null}

      {!canReview && review.mine === null ? (
        <p className={orderStyles.muted}>{t('review.window_closed_info')}</p>
      ) : null}
    </section>
  );
}

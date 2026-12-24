'use client';

import type { Review, ReviewsPage } from '@bholtav/validation';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fetchUserReviews } from '@/lib/trust/trust-api';
import { ReviewItem } from './ReviewItem';
import styles from './Trust.module.css';

export interface ReviewsListProps {
  userId: string;
  /** The first page, rendered on the server. */
  initial: ReviewsPage;
}

/** The visible reviews a user received, newest first, with "Show more reviews" (cursor paging). */
export function ReviewsList({ userId, initial }: ReviewsListProps) {
  const { t, translateCode, language } = useI18n();
  const { client } = useAuth();
  const [items, setItems] = useState<Review[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.nextCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMore = async () => {
    if (loading || cursor === null) return;
    setLoading(true);
    setError(null);
    const result = await fetchUserReviews(client, userId, cursor);
    setLoading(false);
    if (!result.ok) {
      setError(result.key);
      return;
    }
    // A review is listed once even if the pages overlap.
    setItems((current) => {
      const seen = new Set(current.map((review) => review.id));
      return [...current, ...result.data.items.filter((review) => !seen.has(review.id))];
    });
    setCursor(result.data.nextCursor);
  };

  if (items.length === 0) return <p className={styles.muted}>{t('reviews.empty')}</p>;

  return (
    <>
      <ul className={styles.reviews}>
        {items.map((review) => (
          <li key={review.id}>
            <ReviewItem review={review} t={t} language={language} />
          </li>
        ))}
      </ul>
      {error === null ? null : (
        <p className={styles.error} role="alert">
          {translateCode(error)}
        </p>
      )}
      {cursor === null ? (
        items.length > initial.items.length ? (
          <p className={styles.muted}>{t('reviews.end')}</p>
        ) : null
      ) : (
        <Button
          variant="secondary"
          busy={loading}
          onClick={() => {
            void loadMore();
          }}
        >
          {loading ? t('reviews.loading_more') : t('reviews.load_more')}
        </Button>
      )}
    </>
  );
}

import { type CreateReviewRequest, MAX_REVIEW_COMMENT_LENGTH } from '@bholtav/validation';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/i18n-context';
import { deadlineText } from '@/lib/offers/format';
import { type ReviewFormErrors, validateReviewForm } from '@/lib/reviews/review-form';
import { daysLeft } from '@/lib/trust/format';

/** The star values (1 to `MAX_RATING`). */
const STARS = [1, 2, 3, 4, 5] as const;
type StarValue = (typeof STARS)[number];
const STAR_LABELS = {
  1: 'review.form.star.1',
  2: 'review.form.star.2',
  3: 'review.form.star.3',
  4: 'review.form.star.4',
  5: 'review.form.star.5',
} as const satisfies Record<StarValue, AppMessageKey>;

/**
 * Rate the other side of a completed order: 1–5 stars and an optional public comment, checked
 * with the shared rules (contact details refused) before sending. Explains the double-blind rule
 * and the deadline. Reviews cannot be changed after sending.
 */
export function ReviewForm({
  otherName,
  deadline,
  now,
  submitting,
  error,
  onSubmit,
}: {
  /** The other side's public name (null: deleted account). */
  otherName: string | null;
  /** Rate before this (ISO). */
  deadline: string | null;
  /** The current time (for the days left). */
  now: number;
  submitting: boolean;
  /** A translated error from the server. */
  error: string | null;
  onSubmit: (body: CreateReviewRequest) => void;
}) {
  const { t, translateCode, language } = useI18n();
  const [rating, setRating] = useState<StarValue | null>(null);
  const [comment, setComment] = useState('');
  const [errors, setErrors] = useState<ReviewFormErrors>({});
  const name = otherName ?? t('review.deleted_user');

  const submit = () => {
    const result = validateReviewForm({ rating, comment });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onSubmit(result.value);
  };

  return (
    <View testID="review-form" className="gap-3 rounded-lg bg-surface p-3 dark:bg-surface-dark">
      <Text accessibilityRole="header" className="text-lg font-bold text-text dark:text-text-dark">
        {otherName === null
          ? t('review.form.title_generic')
          : t('review.form.title', { name: otherName })}
      </Text>
      {deadline === null ? null : (
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('review.form.deadline', { date: deadlineText(deadline, language) })}
        </Text>
      )}

      <View className="gap-1">
        <Text className="text-sm font-medium text-text dark:text-text-dark">
          {t('review.form.rating_label')}
        </Text>
        <View accessibilityRole="radiogroup" className="flex-row gap-1">
          {STARS.map((value) => {
            const selected = rating !== null && value <= rating;
            return (
              <Pressable
                key={value}
                testID={`review-star-${String(value)}`}
                accessibilityRole="radio"
                accessibilityLabel={[
                  t('review.form.star_a11y', { count: value }),
                  t(STAR_LABELS[value]),
                ].join(', ')}
                accessibilityState={{ checked: rating === value, disabled: submitting }}
                disabled={submitting}
                hitSlop={4}
                onPress={() => {
                  setRating(value);
                  setErrors((current) => ({ ...current, rating: undefined }));
                }}
                className="min-h-12 min-w-12 items-center justify-center active:opacity-70"
              >
                <Text
                  className={`text-3xl ${
                    selected
                      ? 'text-accent-text dark:text-accent-text-dark'
                      : 'text-border-strong dark:text-border-strong-dark'
                  }`}
                >
                  {selected ? '★' : '☆'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {rating === null ? null : (
          <Text className="text-sm text-text dark:text-text-dark">{t(STAR_LABELS[rating])}</Text>
        )}
        {errors.rating === undefined ? null : (
          <Text
            accessibilityLiveRegion="polite"
            className="text-sm text-danger dark:text-danger-dark"
          >
            {translateCode(errors.rating)}
          </Text>
        )}
      </View>

      <TextField
        label={t('review.form.comment_label')}
        placeholder={t('review.form.comment_placeholder')}
        hint={t('review.form.comment_hint')}
        error={errors.comment === undefined ? undefined : translateCode(errors.comment)}
        value={comment}
        onChangeText={(text) => {
          setComment(text);
          setErrors((current) => ({ ...current, comment: undefined }));
        }}
        editable={!submitting}
        multiline
        maxLength={MAX_REVIEW_COMMENT_LENGTH}
        testID="review-comment"
      />

      <Text className="text-sm text-text-muted dark:text-text-muted-dark">
        {deadline === null
          ? t('review.form.final')
          : [
              t('review.blind.explanation', { name, days: daysLeft(deadline, now) }),
              t('review.form.final'),
            ].join(' ')}
      </Text>
      {error === null ? null : <Notice message={error} />}
      <Button
        label={submitting ? t('review.form.sending') : t('review.form.submit')}
        loading={submitting}
        disabled={submitting}
        onPress={submit}
      />
    </View>
  );
}

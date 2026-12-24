'use client';

import { MAX_REVIEW_COMMENT_LENGTH, type CreateReviewRequest } from '@bholtav/validation';
import { useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { TextArea } from '@/components/TextArea';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { RATING_VALUES, starLabelKey, validateReviewForm } from '@/lib/trust/trust';
import styles from './Trust.module.css';

export interface ReviewFormProps {
  busy: boolean;
  /** A code from the server to show. */
  error: string | null;
  onSubmit: (body: CreateReviewRequest) => void;
}

/**
 * 1–5 stars (a radio group: arrow keys work) and an optional public comment. Checked with the
 * shared schema first, including the contact-details check (phone numbers, UPI IDs and email
 * addresses are refused because comments are public). The server checks everything again.
 */
export function ReviewForm({ busy, error, onSubmit }: ReviewFormProps) {
  const { t, translateCode } = useI18n();
  const name = useId();
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [invalid, setInvalid] = useState<{ field: 'rating' | 'comment'; key: string } | null>(null);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const result = validateReviewForm(rating, comment);
    if (!result.ok) {
      setInvalid({ field: result.field, key: result.key });
      return;
    }
    setInvalid(null);
    onSubmit(result.body);
  };

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <fieldset
        className={styles.starGroup}
        aria-describedby={invalid?.field === 'rating' ? `${name}-error` : undefined}
      >
        <legend>{t('review.form.rating_label')}</legend>
        {RATING_VALUES.map((value) => (
          <label key={value} className={styles.star} title={t(starLabelKey(value))}>
            <input
              type="radio"
              name={name}
              value={value}
              checked={rating === value}
              disabled={busy}
              aria-label={t('review.form.star_choice', {
                stars: t('review.form.star_a11y', { count: value }),
                label: t(starLabelKey(value)),
              })}
              onChange={() => {
                setRating(value);
                if (invalid?.field === 'rating') setInvalid(null);
              }}
            />
            <span
              aria-hidden="true"
              className={[styles.starIcon, rating !== null && value <= rating ? styles.starOn : '']
                .filter(Boolean)
                .join(' ')}
            >
              ★
            </span>
          </label>
        ))}
      </fieldset>
      {rating === null ? null : (
        <p className={styles.starChoice} aria-live="polite">
          {t(starLabelKey(rating))}
        </p>
      )}
      {invalid?.field === 'rating' ? (
        <p id={`${name}-error`} className={styles.error} role="alert">
          {translateCode(invalid.key)}
        </p>
      ) : null}

      <TextArea
        label={t('review.form.comment_label')}
        placeholder={t('review.form.comment_placeholder')}
        hint={t('review.form.comment_hint')}
        value={comment}
        maxLength={MAX_REVIEW_COMMENT_LENGTH}
        rows={4}
        disabled={busy}
        counter={t('chat.composer.counter', {
          count: comment.length,
          max: MAX_REVIEW_COMMENT_LENGTH,
        })}
        error={invalid?.field === 'comment' ? translateCode(invalid.key) : null}
        onChange={(event) => {
          setComment(event.target.value);
          if (invalid?.field === 'comment') setInvalid(null);
        }}
      />

      <p className={styles.muted}>{t('review.form.final')}</p>
      {error === null ? null : (
        <p className={styles.error} role="alert">
          {translateCode(error)}
        </p>
      )}
      <Button type="submit" busy={busy}>
        {busy ? t('review.form.sending') : t('review.form.submit')}
      </Button>
    </form>
  );
}

'use client';

import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './Favorites.module.css';

export interface SaveHeartProps {
  title: string;
  saved: boolean;
  onToggle: () => void;
}

/** The heart on a listing card: saves or removes the listing (signed-in users only). */
export function SaveHeart({ title, saved, onToggle }: SaveHeartProps) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className={styles.heart}
      aria-pressed={saved}
      aria-label={
        saved ? t('favorites.unsave_label', { title }) : t('favorites.save_label', { title })
      }
      onClick={onToggle}
    >
      <span aria-hidden="true">{saved ? '♥' : '♡'}</span>
    </button>
  );
}

'use client';

import { useI18n } from '@/lib/i18n/I18nProvider';
import type { UploadItem } from '@/lib/sell/upload-list';
import { ProgressBar } from './ProgressBar';
import styles from './Sell.module.css';

export interface UploadStatusLineProps {
  item: UploadItem<unknown>;
  onRetry: () => void;
}

/**
 * The state of one upload: a progress bar while sending, then "Processing…", "Uploaded" or the
 * error with Retry. The state word is announced (aria-live); the percentage is not, to keep screen
 * readers quiet while a file is sent.
 */
export function UploadStatusLine({ item, onRetry }: UploadStatusLineProps) {
  const { t, translateCode } = useI18n();
  const percent = Math.round(item.progress * 100);
  const state =
    item.status === 'waiting'
      ? t('sell.upload.waiting')
      : item.status === 'uploading'
        ? t('sell.upload.progress', { percent })
        : item.status === 'processing'
          ? t('sell.upload.processing')
          : item.status === 'ready'
            ? t('sell.upload.done')
            : t('sell.upload.failed');
  return (
    <div className={styles.stack} style={{ gap: '0.25rem' }}>
      {item.status === 'uploading' || item.status === 'waiting' ? (
        <ProgressBar
          value={item.progress}
          label={t('sell.upload.progress', { percent })}
          valueText={t('sell.upload.progress', { percent })}
        />
      ) : null}
      <p className={item.status === 'failed' ? styles.error : styles.small} aria-hidden="true">
        {state}
      </p>
      {/* Announced in steps of 25% so a screen reader is not flooded while a file is sent. */}
      <span className={styles.visuallyHidden} aria-live="polite" aria-atomic="true">
        {item.status === 'uploading'
          ? t('sell.upload.progress', { percent: Math.floor(percent / 25) * 25 })
          : state}
      </span>
      {item.status === 'failed' && item.errorKey !== null ? (
        <p className={styles.small} role="alert">
          {translateCode(item.errorKey, 'common.error.unexpected')}
        </p>
      ) : null}
      {item.status === 'failed' && item.canRetry ? (
        <button type="button" className={styles.iconButton} onClick={onRetry}>
          {t('sell.upload.retry')}
        </button>
      ) : null}
    </div>
  );
}

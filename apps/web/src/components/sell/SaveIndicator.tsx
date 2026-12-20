'use client';

import { useI18n } from '@/lib/i18n/I18nProvider';
import type { SaveStatus } from '@/lib/sell/draft-saver';
import styles from './Sell.module.css';

export interface SaveIndicatorProps {
  status: SaveStatus;
  errorKey: string | null;
  onRetry: () => void;
}

/** Auto-save state for drafts: "Saving…", "All changes saved", "Couldn't save – Retry". */
export function SaveIndicator({ status, errorKey, onRetry }: SaveIndicatorProps) {
  const { t, translateCode } = useI18n();
  const text =
    status === 'pending' || status === 'saving'
      ? t('sell.save.saving')
      : status === 'saved'
        ? t('sell.save.saved')
        : status === 'error'
          ? t('sell.save.failed')
          : status === 'invalid'
            ? t('sell.nav.fix_errors')
            : '';
  return (
    <div className={styles.saveState}>
      <span role="status" aria-live="polite" aria-atomic="true">
        {text}
        {status === 'error' && errorKey !== null ? ` – ${translateCode(errorKey)}` : ''}
      </span>
      {status === 'error' ? (
        <button type="button" className={styles.iconButton} onClick={onRetry}>
          {t('sell.save.retry')}
        </button>
      ) : null}
    </div>
  );
}

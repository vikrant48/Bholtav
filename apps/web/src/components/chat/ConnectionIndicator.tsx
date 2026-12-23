'use client';

import { useConnectionState } from '@/lib/chat/ChatRealtimeProvider';
import { useI18n } from '@/lib/i18n/I18nProvider';
import styles from './Chat.module.css';

/** "Connecting…", "Reconnecting…" or "You are offline…"; nothing while connected. */
export function ConnectionIndicator() {
  const { t } = useI18n();
  const state = useConnectionState();
  if (state === null || state === 'connected') return null;
  return (
    <p className={styles.connection} role="status" aria-live="polite">
      {t(`chat.connection.${state}`)}
    </p>
  );
}

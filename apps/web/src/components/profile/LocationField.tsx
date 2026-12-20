'use client';

import type { Coordinates } from '@bholtav/api-client';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { locate } from '@/lib/profile/location';
import styles from './ProfileForm.module.css';

type LocateState = 'idle' | 'locating' | 'denied' | 'unavailable';

export interface LocationFieldProps {
  value: Coordinates | null;
  onChange: (value: Coordinates | null) => void;
  /** Translated validation error, if any. */
  error?: string | null;
  /** Geolocation API (tests). */
  geolocation?: Geolocation;
}

/**
 * "Use my current location". The coordinates are kept for the API but never displayed: the screen
 * only says that a location is saved (brief §5: exact location is private).
 */
export function LocationField({ value, onChange, error, geolocation }: LocationFieldProps) {
  const { t } = useI18n();
  const [state, setState] = useState<LocateState>('idle');

  const onLocate = async () => {
    setState('locating');
    const result = await locate(geolocation ?? navigator.geolocation);
    if (result.status === 'ok') {
      onChange(result.location);
      setState('idle');
    } else {
      setState(result.status);
    }
  };

  return (
    <div className={styles.group}>
      <p className={styles.label}>{t('profile.location_label')}</p>
      <p className={styles.hint}>{t('profile.location_hint')}</p>
      {value === null ? (
        <Button
          variant="secondary"
          busy={state === 'locating'}
          onClick={() => {
            void onLocate();
          }}
        >
          {state === 'locating'
            ? t('profile.location_locating')
            : t('profile.location_use_current')}
        </Button>
      ) : (
        <div className={styles.locationSet}>
          <span role="status">{t('profile.location_set')}</span>
          <Button
            variant="ghost"
            inline
            onClick={() => {
              onChange(null);
            }}
          >
            {t('profile.location_clear')}
          </Button>
        </div>
      )}
      {state === 'denied' ? <p role="alert">{t('profile.location_denied')}</p> : null}
      {state === 'unavailable' ? <p role="alert">{t('profile.location_unavailable')}</p> : null}
      {error === undefined || error === null ? null : <p role="alert">{error}</p>}
    </div>
  );
}

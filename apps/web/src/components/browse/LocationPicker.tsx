'use client';

import { CITIES, findCity } from '@bholtav/validation';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { Dialog } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { localizedText } from '@/lib/browse/format';
import {
  cityLocation,
  currentLocation,
  saveBuyerLocation,
  type BuyerLocation,
} from '@/lib/browse/location';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { locate } from '@/lib/profile/location';
import styles from './Browse.module.css';

type LocateState = 'idle' | 'locating' | 'denied' | 'unavailable';

export interface LocationPickerProps {
  /** The saved buyer location (null: all of India). */
  location: BuyerLocation | null;
  /**
   * Called after a choice. Default: save it in the cookie and render the page again on the server
   * (the feed and results follow the new location).
   */
  onChange?: (location: BuyerLocation | null) => void;
  /** Geolocation API (tests). */
  geolocation?: Geolocation;
}

/** "Near Bengaluru ▾": choose a city, use the current position, or all of India. */
export function LocationPicker({ location, onChange, geolocation }: LocationPickerProps) {
  const { t, language } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [locateState, setLocateState] = useState<LocateState>('idle');

  const city = location === null || location.city === null ? undefined : findCity(location.city);
  const label =
    location === null
      ? t('browse.location.all_india')
      : city === undefined
        ? t('browse.location.current')
        : t('browse.location.near', { place: localizedText(city.name, language) });

  const choose = (next: BuyerLocation | null) => {
    setOpen(false);
    setLocateState('idle');
    if (onChange !== undefined) {
      onChange(next);
      return;
    }
    saveBuyerLocation(next);
    router.refresh();
  };

  const locateMe = async () => {
    setLocateState('locating');
    const result = await locate(
      geolocation ?? (typeof navigator === 'undefined' ? undefined : navigator.geolocation),
    );
    if (result.status === 'ok') {
      choose(currentLocation(result.location));
    } else {
      setLocateState(result.status);
    }
  };

  return (
    <>
      <button
        type="button"
        className={styles.locationButton}
        aria-haspopup="dialog"
        aria-label={`${t('browse.location.title')}: ${label}. ${t('browse.location.change')}`}
        onClick={() => {
          setOpen(true);
        }}
      >
        <span aria-hidden="true">📍</span>
        {label}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <Dialog
          title={t('browse.location.title')}
          closeLabel={t('common.close')}
          onClose={() => {
            setOpen(false);
            setLocateState('idle');
          }}
        >
          <div className={styles.filters}>
            <Button
              variant="secondary"
              busy={locateState === 'locating'}
              onClick={() => {
                void locateMe();
              }}
            >
              {locateState === 'locating'
                ? t('browse.location.locating')
                : t('browse.location.use_current')}
            </Button>
            {locateState === 'denied' ? (
              <Notice tone="error">{t('browse.location.denied')}</Notice>
            ) : null}
            {locateState === 'unavailable' ? (
              <Notice tone="error">{t('browse.location.unavailable')}</Notice>
            ) : null}
            <button
              type="button"
              className={styles.listButton}
              aria-current={location === null ? 'true' : undefined}
              onClick={() => {
                choose(null);
              }}
            >
              {t('browse.location.all_india')}
            </button>
            <h3 className={styles.filterTitle}>{t('browse.location.choose_city')}</h3>
            <ul className={styles.cityList}>
              {CITIES.map((entry) => (
                <li key={entry.slug}>
                  <button
                    type="button"
                    className={styles.listButton}
                    aria-current={location?.city === entry.slug ? 'true' : undefined}
                    onClick={() => {
                      choose(cityLocation(entry));
                    }}
                  >
                    {localizedText(entry.name, language)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

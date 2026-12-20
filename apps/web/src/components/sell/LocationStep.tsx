'use client';

import type { Coordinates } from '@bholtav/api-client';
import { MAX_LOCALITY_LENGTH, type SellDraftValues } from '@bholtav/validation';
import { useState, type ComponentType } from 'react';
import { Button } from '@/components/Button';
import { Notice } from '@/components/Notice';
import { TextField } from '@/components/TextField';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { locate } from '@/lib/profile/location';
import { INDIA_VIEW, LocationMap, PLACE_ZOOM, type LocationMapProps } from './LocationMap';
import styles from './Sell.module.css';

type LocateState = 'idle' | 'locating' | 'denied' | 'unavailable';

export interface LocationStepProps {
  values: SellDraftValues;
  onEdit: (changes: Partial<SellDraftValues>) => void;
  errors: Readonly<Record<string, string>>;
  /** The seller's default location (profile), where the map starts. */
  defaultLocation: Coordinates | null;
  readOnly: boolean;
  /** Geolocation API (tests). */
  geolocation?: Geolocation;
  /** The map (tests pass a light stand-in; default: MapLibre). */
  mapComponent?: ComponentType<LocationMapProps>;
}

/**
 * Step 6: where the item is. GPS or a map pin; the area name is typed by the seller. Buyers only
 * ever see an approximate area of about 1 km; the exact point is never shown as text.
 */
export function LocationStep({
  values,
  onEdit,
  errors,
  defaultLocation,
  readOnly,
  geolocation,
  mapComponent: MapComponent = LocationMap,
}: LocationStepProps) {
  const { t, translateCode } = useI18n();
  const [locateState, setLocateState] = useState<LocateState>('idle');

  const onLocate = async () => {
    setLocateState('locating');
    const result = await locate(
      geolocation ?? (typeof navigator === 'undefined' ? undefined : navigator.geolocation),
    );
    if (result.status === 'ok') {
      onEdit({ location: result.location });
      setLocateState('idle');
    } else {
      setLocateState(result.status);
    }
  };

  const locationError = errors.location ?? errors['location.lat'] ?? errors['location.lng'];
  const localityError = errors.locality;

  return (
    <div className={styles.stack}>
      <Notice>{t('sell.location.privacy')}</Notice>
      {readOnly ? null : (
        <Button
          variant="secondary"
          busy={locateState === 'locating'}
          onClick={() => {
            void onLocate();
          }}
        >
          {locateState === 'locating'
            ? t('sell.location.locating')
            : t('sell.location.use_current')}
        </Button>
      )}
      {locateState === 'denied' ? <Notice tone="error">{t('sell.location.denied')}</Notice> : null}
      {locateState === 'unavailable' ? (
        <Notice tone="error">{t('sell.location.unavailable')}</Notice>
      ) : null}
      <MapComponent
        value={values.location}
        fallback={
          defaultLocation === null ? INDIA_VIEW : { center: defaultLocation, zoom: PLACE_ZOOM }
        }
        readOnly={readOnly}
        onChange={(location) => {
          onEdit({ location });
        }}
      />
      <p className={styles.progressText} role="status">
        {values.location === null ? '' : t('sell.location.pin_set')}
      </p>
      {locationError === undefined ? null : (
        <Notice tone="error">{translateCode(locationError)}</Notice>
      )}
      <TextField
        label={t('sell.location.locality_label')}
        hint={t('sell.location.locality_hint')}
        placeholder={t('sell.location.locality_placeholder')}
        autoComplete="address-level2"
        maxLength={MAX_LOCALITY_LENGTH}
        value={values.locality ?? ''}
        readOnly={readOnly}
        error={localityError === undefined ? null : translateCode(localityError)}
        onChange={(event) => {
          onEdit({ locality: event.target.value });
        }}
      />
    </div>
  );
}

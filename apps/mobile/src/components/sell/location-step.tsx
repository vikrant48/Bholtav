import type { Coordinates } from '@bholtav/api-client';
import { MAX_LOCALITY_LENGTH, type SellDraftValues } from '@bholtav/validation';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/button';
import { Heading } from '@/components/heading';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useI18n } from '@/lib/i18n/i18n-context';
import { useSellDevice } from '@/lib/sell/sell-device';
import type { SellEdits } from '@/lib/sell/wizard-state';
import { LocationMap } from './location-map';

type LocateState = 'idle' | 'locating' | 'denied' | 'unavailable';

/**
 * Step 6: where the item is. GPS or a map pin; the area name is filled in from the device's
 * geocoder and can be edited. The exact point is private: it is never shown as text, and buyers
 * only see an area of about 1 km.
 */
export function LocationStep({
  values,
  onEdit,
  errorFor,
  startAt,
  readOnly,
}: {
  values: SellDraftValues;
  onEdit: (edit: SellEdits) => void;
  errorFor: (path: string) => string | undefined;
  /** The profile's default location, if any. */
  startAt: Coordinates | null;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const device = useSellDevice();
  const [locate, setLocate] = useState<LocateState>('idle');
  /** The area text last filled in automatically: replaced again, unlike text the seller typed. */
  const autoLocality = useRef<string | null>(null);
  const localityRef = useRef(values.locality);
  useEffect(() => {
    localityRef.current = values.locality;
  }, [values.locality]);

  const setPoint = async (point: Coordinates) => {
    onEdit({ location: point });
    const area = await device.reverseGeocode(point);
    const current = localityRef.current?.trim() ?? '';
    if (area !== null && (current === '' || current === autoLocality.current)) {
      autoLocality.current = area;
      onEdit({ locality: area });
    }
  };

  const locateMe = async () => {
    setLocate('locating');
    const result = await device.locate();
    if (result.status === 'ok') {
      setLocate('idle');
      await setPoint(result.coordinates);
    } else {
      setLocate(result.status);
    }
  };

  const locationError = errorFor('location');

  return (
    <View className="gap-4">
      <Heading title={t('sell.location.title')} subtitle={t('sell.location.subtitle')} />
      <Notice tone="info" message={t('sell.location.privacy')} />

      {readOnly ? null : (
        <Button
          label={
            locate === 'locating' ? t('sell.location.locating') : t('sell.location.use_current')
          }
          variant="secondary"
          loading={locate === 'locating'}
          onPress={() => {
            void locateMe();
          }}
        />
      )}
      {locate === 'denied' ? <Notice message={t('sell.location.denied')} /> : null}
      {locate === 'unavailable' ? <Notice message={t('sell.location.unavailable')} /> : null}

      <LocationMap
        location={values.location}
        startAt={startAt}
        label={t('sell.location.map_label')}
        unavailable={<Notice message={t('sell.location.map_unavailable')} />}
        onMoved={(point) => {
          if (!readOnly) void setPoint(point);
        }}
      />
      <Text
        accessibilityLiveRegion="polite"
        className="text-sm text-text-muted dark:text-text-muted-dark"
      >
        {values.location === null ? t('sell.location.pin_hint') : t('sell.location.pin_set')}
      </Text>
      {locationError === undefined ? null : <Notice message={locationError} />}

      <TextField
        label={t('sell.location.locality_label')}
        placeholder={t('sell.location.locality_placeholder')}
        hint={t('sell.location.locality_hint')}
        value={values.locality ?? ''}
        maxLength={MAX_LOCALITY_LENGTH}
        editable={!readOnly}
        error={errorFor('locality')}
        onChangeText={(locality) => {
          onEdit({ locality });
        }}
      />
    </View>
  );
}

import type { MyProfile } from '@bholtav/api-client';
import { MAX_DISPLAY_NAME_LENGTH, MAX_LOCALITY_LENGTH } from '@bholtav/validation';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { LanguageSelector } from '@/components/language-selector';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { type CurrentLocationResult, getCurrentLocation } from '@/lib/location';
import { pickProfilePhoto } from '@/lib/photo-picker';
import { useSaveProfile } from '@/lib/profile';
import { buildProfileRequest, type ProfileFormValues } from '@/lib/profile-form';
import { issueKeysByField } from '@/lib/zod-issues';

export interface ProfileFormProps {
  initialValues: ProfileFormValues;
  submitLabel: string;
  onSaved: (profile: MyProfile) => void;
  /** Overridable for tests; defaults to expo-location / expo-image-picker. */
  locate?: () => Promise<CurrentLocationResult>;
  pickPhoto?: () => Promise<string | null>;
}

type LocationState = 'idle' | 'locating' | 'denied' | 'unavailable';

/** Profile setup and edit: name, photo (preview only), location, area and language. */
export function ProfileForm({
  initialValues,
  submitLabel,
  onSaved,
  locate = getCurrentLocation,
  pickPhoto = pickProfilePhoto,
}: ProfileFormProps) {
  const { t, translateCode, setLanguage } = useI18n();
  const readError = useApiErrorReader();
  const save = useSaveProfile();
  const [values, setValues] = useState(initialValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [locationState, setLocationState] = useState<LocationState>('idle');
  // TODO(Step 7 – Media upload): upload the picked photo and save its key with the profile.
  const [photoUri, setPhotoUri] = useState<string | null>(null);

  const update = (patch: Partial<ProfileFormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
  };

  const locateMe = async () => {
    setLocationState('locating');
    const result = await locate();
    if (result.status === 'ok') {
      update({ location: result.coordinates });
      setLocationState('idle');
    } else {
      setLocationState(result.status);
    }
  };

  const choosePhoto = async () => {
    const uri = await pickPhoto().catch(() => null);
    if (uri !== null) setPhotoUri(uri);
  };

  const submit = () => {
    setFormError(null);
    const parsed = buildProfileRequest(values);
    if (!parsed.success) {
      const keys = issueKeysByField(parsed.error);
      setFieldErrors(
        Object.fromEntries(Object.entries(keys).map(([field, key]) => [field, translateCode(key)])),
      );
      return;
    }
    setFieldErrors({});
    save.mutate(parsed.data, {
      onSuccess: onSaved,
      onError: (error) => {
        const shown = readError(error);
        const byField: Record<string, string> = {};
        for (const [path, message] of Object.entries(shown.fieldMessages)) {
          byField[path.split('.')[0] ?? path] ??= message;
        }
        if (Object.keys(byField).length > 0) setFieldErrors(byField);
        else setFormError(shown.message);
      },
    });
  };

  const locationMessage =
    locationState === 'denied'
      ? t('profile.location_denied')
      : locationState === 'unavailable'
        ? t('profile.location_unavailable')
        : null;

  return (
    <View className="gap-5">
      {formError === null ? null : <Notice message={formError} />}

      <TextField
        label={t('profile.name_label')}
        hint={t('profile.name_hint')}
        error={fieldErrors.displayName}
        value={values.displayName}
        onChangeText={(displayName) => {
          update({ displayName });
        }}
        maxLength={MAX_DISPLAY_NAME_LENGTH}
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
      />

      <View className="gap-2">
        <Text className="text-sm font-medium text-text dark:text-text-dark">
          {t('profile.photo_label')}
        </Text>
        {photoUri === null ? null : (
          <View className="gap-2">
            <Image
              source={{ uri: photoUri }}
              accessibilityLabel={t('profile.photo_preview')}
              className="h-24 w-24 rounded-full"
            />
            <Text className="text-sm text-text-muted dark:text-text-muted-dark">
              {t('profile.photo_not_saved')}
            </Text>
          </View>
        )}
        <Button
          label={photoUri === null ? t('profile.photo_choose') : t('profile.photo_change')}
          variant="secondary"
          onPress={() => {
            void choosePhoto();
          }}
        />
      </View>

      <View className="gap-2">
        <Text className="text-sm font-medium text-text dark:text-text-dark">
          {t('profile.location_label')}
        </Text>
        <Text className="text-sm text-text-muted dark:text-text-muted-dark">
          {t('profile.location_hint')}
        </Text>
        {values.location === null ? (
          <Button
            label={
              locationState === 'locating'
                ? t('profile.location_locating')
                : t('profile.location_use_current')
            }
            variant="secondary"
            loading={locationState === 'locating'}
            onPress={() => {
              void locateMe();
            }}
          />
        ) : (
          <View className="gap-2">
            <Text
              accessibilityLiveRegion="polite"
              className="text-base font-medium text-text dark:text-text-dark"
            >
              {t('profile.location_set')}
            </Text>
            <Button
              label={t('profile.location_clear')}
              variant="ghost"
              onPress={() => {
                update({ location: null });
              }}
            />
          </View>
        )}
        {locationMessage === null ? null : (
          <Text
            accessibilityLiveRegion="polite"
            className="text-sm text-text-muted dark:text-text-muted-dark"
          >
            {locationMessage}
          </Text>
        )}
        {fieldErrors.defaultLocation === undefined ? null : (
          <Text className="text-sm text-danger dark:text-danger-dark">
            {fieldErrors.defaultLocation}
          </Text>
        )}
      </View>

      <TextField
        label={t('profile.locality_label')}
        placeholder={t('profile.locality_placeholder')}
        error={fieldErrors.defaultLocality}
        value={values.locality}
        onChangeText={(locality) => {
          update({ locality });
        }}
        maxLength={MAX_LOCALITY_LENGTH}
        autoComplete="postal-address-locality"
        textContentType="addressCity"
      />

      <LanguageSelector
        label={t('profile.language_label')}
        value={values.language}
        onChange={(language) => {
          update({ language });
          setLanguage(language);
        }}
      />

      <Button
        label={save.isPending ? t('common.saving') : submitLabel}
        loading={save.isPending}
        onPress={submit}
      />
    </View>
  );
}

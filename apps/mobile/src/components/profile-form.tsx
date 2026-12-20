import { type Media, MediaUploadError, type MyProfile } from '@bholtav/api-client';
import { MAX_DISPLAY_NAME_LENGTH, MAX_LOCALITY_LENGTH } from '@bholtav/validation';
import { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { Button } from '@/components/button';
import { LanguageSelector } from '@/components/language-selector';
import { Notice } from '@/components/notice';
import { TextField } from '@/components/text-field';
import { useApiErrorReader } from '@/lib/api-error';
import { useI18n } from '@/lib/i18n/i18n-context';
import { type CurrentLocationResult, getCurrentLocation } from '@/lib/location';
import { type PickedPhoto, pickProfilePhoto } from '@/lib/photo-picker';
import { uploadProfilePhoto } from '@/lib/photo-upload';
import { useSaveProfile } from '@/lib/profile';
import { buildProfileRequest, type ProfileFormValues } from '@/lib/profile-form';
import { useServices } from '@/lib/services';
import { issueKeysByField } from '@/lib/zod-issues';

export interface ProfileFormProps {
  initialValues: ProfileFormValues;
  submitLabel: string;
  onSaved: (profile: MyProfile) => void;
  /** Overridable for tests; defaults to expo-location / expo-image-picker. */
  locate?: () => Promise<CurrentLocationResult>;
  pickPhoto?: () => Promise<PickedPhoto | null>;
  /** Overridable for tests; defaults to the presigned upload through the API. */
  uploadPhoto?: (photo: PickedPhoto, signal: AbortSignal) => Promise<Media>;
}

type LocationState = 'idle' | 'locating' | 'denied' | 'unavailable';

type PhotoState =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'ready' }
  | { kind: 'removed' }
  | { kind: 'error'; code: string };

/** Profile setup and edit: name, photo, location, area and language. */
export function ProfileForm({
  initialValues,
  submitLabel,
  onSaved,
  locate = getCurrentLocation,
  pickPhoto = pickProfilePhoto,
  uploadPhoto,
}: ProfileFormProps) {
  const { manager } = useServices();
  const { t, translateCode, setLanguage } = useI18n();
  const readError = useApiErrorReader();
  const save = useSaveProfile();
  const [values, setValues] = useState(initialValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [locationState, setLocationState] = useState<LocationState>('idle');
  const [photoUri, setPhotoUri] = useState<string | null>(initialValues.avatarUrl);
  const [photoState, setPhotoState] = useState<PhotoState>({ kind: 'idle' });
  // Only the latest picked photo may report back.
  const uploadRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      uploadRef.current?.abort();
    },
    [],
  );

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
    const photo = await pickPhoto().catch(() => null);
    if (photo === null) return;
    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    setPhotoUri(photo.uri);
    setPhotoState({ kind: 'uploading' });
    try {
      const media = await (
        uploadPhoto ?? ((picked, signal) => uploadProfilePhoto(manager.client, picked, signal))
      )(photo, controller.signal);
      if (controller.signal.aborted) return;
      update({ avatarMediaId: media.id });
      setPhotoState({ kind: 'ready' });
    } catch (error) {
      if (controller.signal.aborted) return;
      // The previous photo (if any) stays as it is.
      update({ avatarMediaId: undefined });
      setPhotoState({
        kind: 'error',
        code: error instanceof MediaUploadError ? error.code : 'common.error.network',
      });
    } finally {
      if (uploadRef.current === controller) uploadRef.current = null;
    }
  };

  const removePhoto = () => {
    uploadRef.current?.abort();
    uploadRef.current = null;
    setPhotoUri(null);
    setPhotoState({ kind: 'removed' });
    update({ avatarMediaId: initialValues.avatarUrl === null ? undefined : null });
  };

  const photoMessage =
    photoState.kind === 'uploading'
      ? t('profile.photo_uploading')
      : photoState.kind === 'ready'
        ? t('profile.photo_ready')
        : photoState.kind === 'removed' && initialValues.avatarUrl !== null
          ? t('profile.photo_removed')
          : photoState.kind === 'error'
            ? translateCode(photoState.code)
            : null;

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
            <Button label={t('profile.photo_remove')} variant="ghost" onPress={removePhoto} />
          </View>
        )}
        {photoMessage === null ? null : (
          <Text
            accessibilityLiveRegion="polite"
            className={
              photoState.kind === 'error'
                ? 'text-sm text-danger dark:text-danger-dark'
                : 'text-sm text-text-muted dark:text-text-muted-dark'
            }
          >
            {photoMessage}
          </Text>
        )}
        <Button
          label={photoUri === null ? t('profile.photo_choose') : t('profile.photo_change')}
          variant="secondary"
          loading={photoState.kind === 'uploading'}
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
        disabled={photoState.kind === 'uploading'}
        onPress={submit}
      />
    </View>
  );
}

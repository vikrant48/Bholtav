'use client';

import { profileUpdate, type Coordinates, type MyProfile } from '@bholtav/api-client';
import {
  MAX_LOCALITY_LENGTH,
  updateProfileSchema,
  type SupportedLanguage,
} from '@bholtav/validation';
import { useState, type SubmitEvent } from 'react';
import { Button } from '@/components/Button';
import { LanguageSelect } from '@/components/LanguageSelect';
import { Notice } from '@/components/Notice';
import { screenStyles } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { apiError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/AuthProvider';
import type { AppMessageKey } from '@/lib/i18n/catalogs';
import { useI18n } from '@/lib/i18n/I18nProvider';
import { fieldErrors } from '@/lib/validation';
import { LocationField } from './LocationField';
import { type AvatarChange, PhotoPicker } from './PhotoPicker';

export interface ProfileFormProps {
  /** Current profile (edit) or null (first setup). */
  initial: MyProfile | null;
  submitLabel: AppMessageKey;
  /** Called with the saved profile. Return false to show the generic error. */
  onSaved: (profile: MyProfile) => Promise<boolean> | boolean;
  geolocation?: Geolocation;
}

/** Error paths shown next to their field; any other server error is shown above the form. */
const FIELD_ERROR_PATHS: readonly string[] = [
  'displayName',
  'defaultLocation',
  'defaultLocation.lat',
  'defaultLocality',
];

/** Profile setup and edit: name, photo, default location, area, language. */
export function ProfileForm({ initial, submitLabel, onSaved, geolocation }: ProfileFormProps) {
  const { t, translateCode, language: uiLanguage, setLanguage } = useI18n();
  const { client, setProfile } = useAuth();
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [location, setLocation] = useState<Coordinates | null>(initial?.defaultLocation ?? null);
  const [locality, setLocality] = useState(initial?.defaultLocality ?? '');
  const [language, setFormLanguage] = useState<SupportedLanguage>(
    initial?.preferredLanguage ?? uiLanguage,
  );
  const [avatar, setAvatar] = useState<AvatarChange>(undefined);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const errorText = (path: string): string | null => {
    const key = errors[path];
    return key === undefined ? null : translateCode(key);
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    const parsed = updateProfileSchema.safeParse({
      displayName,
      defaultLocation: location,
      defaultLocality: locality.trim() === '' ? null : locality,
      preferredLanguage: language,
      ...(avatar === undefined ? {} : { avatarMediaId: avatar }),
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const { data, error } = await profileUpdate({ client, body: parsed.data });
      if (data === undefined) {
        const info = apiError(error);
        setErrors(info.fields);
        // A field error is shown once, at its field; the notice is for errors no field shows.
        const atField = Object.keys(info.fields).some((path) => FIELD_ERROR_PATHS.includes(path));
        setFormError(atField ? null : info.key);
        return;
      }
      setProfile(data);
      if (!(await onSaved(data))) setFormError('common.error.unexpected');
    } catch (thrown) {
      setFormError(apiError(thrown).key);
    } finally {
      setBusy(false);
    }
  };

  const locationError = errorText('defaultLocation') ?? errorText('defaultLocation.lat');

  return (
    <form
      className={screenStyles.stack}
      noValidate
      onSubmit={(event) => {
        void onSubmit(event);
      }}
    >
      {formError === null ? null : <Notice tone="error">{translateCode(formError)}</Notice>}
      <TextField
        label={t('profile.name_label')}
        hint={t('profile.name_hint')}
        autoComplete="name"
        value={displayName}
        onChange={(event) => {
          setDisplayName(event.target.value);
        }}
        error={errorText('displayName')}
        required
      />
      <PhotoPicker
        initialUrl={initial?.avatar?.mediumUrl ?? null}
        onChange={setAvatar}
        onBusyChange={setPhotoBusy}
      />
      <LocationField
        value={location}
        onChange={setLocation}
        error={locationError}
        {...(geolocation === undefined ? {} : { geolocation })}
      />
      <TextField
        label={t('profile.locality_label')}
        placeholder={t('profile.locality_placeholder')}
        autoComplete="address-level2"
        maxLength={MAX_LOCALITY_LENGTH}
        value={locality}
        onChange={(event) => {
          setLocality(event.target.value);
        }}
        error={errorText('defaultLocality')}
      />
      <LanguageSelect
        label={t('profile.language_label')}
        value={language}
        onChange={(next) => {
          setFormLanguage(next);
          // The whole app switches at once; the choice is saved with the profile.
          setLanguage(next);
        }}
      />
      <Button type="submit" busy={busy} disabled={photoBusy}>
        {busy ? t('common.saving') : t(submitLabel)}
      </Button>
    </form>
  );
}

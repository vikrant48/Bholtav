import type { Coordinates, MyProfile } from '@bholtav/api-client';
import { type SupportedLanguage, updateProfileSchema } from '@bholtav/validation';

/** What the profile form edits. The photo is separate: it is not saved yet (Step 7). */
export interface ProfileFormValues {
  displayName: string;
  /** Exact point (rounded to ~1 m); never displayed. */
  location: Coordinates | null;
  locality: string;
  language: SupportedLanguage;
}

export function emptyProfileValues(language: SupportedLanguage): ProfileFormValues {
  return { displayName: '', location: null, locality: '', language };
}

export function profileToValues(profile: MyProfile): ProfileFormValues {
  return {
    displayName: profile.displayName,
    location: profile.defaultLocation,
    locality: profile.defaultLocality ?? '',
    language: profile.preferredLanguage,
  };
}

/**
 * Validates the form with the API's own schema and builds the PUT /v1/me/profile body
 * (an empty area becomes null). Issue messages are i18n keys.
 */
export function buildProfileRequest(values: ProfileFormValues) {
  const locality = values.locality.trim();
  return updateProfileSchema.safeParse({
    displayName: values.displayName,
    defaultLocation: values.location,
    defaultLocality: locality === '' ? null : locality,
    preferredLanguage: values.language,
  });
}

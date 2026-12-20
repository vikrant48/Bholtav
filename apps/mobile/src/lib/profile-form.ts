import type { Coordinates, MyProfile } from '@bholtav/api-client';
import { type SupportedLanguage, updateProfileSchema } from '@bholtav/validation';

/** What the profile form edits. */
export interface ProfileFormValues {
  /** The saved photo (medium size), shown until another one is picked. */
  avatarUrl: string | null;
  /** A newly uploaded photo's media ID, null to remove the photo, undefined to keep it. */
  avatarMediaId?: string | null | undefined;
  displayName: string;
  /** Exact point (rounded to ~1 m); never displayed. */
  location: Coordinates | null;
  locality: string;
  language: SupportedLanguage;
}

export function emptyProfileValues(language: SupportedLanguage): ProfileFormValues {
  return { avatarUrl: null, displayName: '', location: null, locality: '', language };
}

export function profileToValues(profile: MyProfile): ProfileFormValues {
  return {
    avatarUrl: profile.avatar?.mediumUrl ?? null,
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
    ...(values.avatarMediaId === undefined ? {} : { avatarMediaId: values.avatarMediaId }),
  });
}

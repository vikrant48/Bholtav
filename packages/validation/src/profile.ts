import { z } from 'zod';
import { coordinatesSchema } from './geo.js';
import { ValidationMessage, typeError } from './messages.js';

/** UI languages (brief §8.5). Add a code here and its translations to add a language. */
export const SUPPORTED_LANGUAGES = ['en', 'hi'] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: SupportedLanguage = 'en';

export const MAX_DISPLAY_NAME_LENGTH = 60;
export const MAX_LOCALITY_LENGTH = 120;

export const languageSchema = z
  .enum(SUPPORTED_LANGUAGES, { error: ValidationMessage.LanguageInvalid })
  .meta({ id: 'Language' });

/** Name other users see. Trimmed; inner spaces kept; counted in Unicode code points. */
export const displayNameSchema = z
  .string({
    error: typeError(ValidationMessage.DisplayNameRequired, ValidationMessage.DisplayNameRequired),
  })
  .trim()
  .min(1, { error: ValidationMessage.DisplayNameRequired, abort: true })
  .refine((value) => Array.from(value).length <= MAX_DISPLAY_NAME_LENGTH, {
    error: ValidationMessage.DisplayNameTooLong,
  });

/** Area name shown with the location, e.g. "Andheri West, Mumbai". Empty means none. */
export const localitySchema = z
  .string()
  .trim()
  .max(MAX_LOCALITY_LENGTH, { error: ValidationMessage.LocalityTooLong });

/**
 * Profile setup and edit (PUT /v1/me/profile: the whole profile each time). The exact default
 * location is private to the owner; other users will only ever see an approximate area.
 */
export const updateProfileSchema = z
  .strictObject({
    displayName: displayNameSchema,
    /** Exact point from GPS or the map pin. Null clears it. */
    defaultLocation: coordinatesSchema.nullable(),
    defaultLocality: localitySchema.nullable(),
    preferredLanguage: languageSchema,
  })
  .meta({ id: 'UpdateProfileRequest' });

/** The signed-in user's own profile (only ever sent to its owner). */
export const myProfileSchema = z
  .object({
    displayName: z.string(),
    /**
     * Storage key of the profile photo, or null.
     * TODO(Step 7 – Media upload): photos are picked in the apps but not uploaded until Step 7.
     */
    avatarKey: z.string().nullable(),
    defaultLocation: coordinatesSchema.nullable(),
    defaultLocality: z.string().nullable(),
    preferredLanguage: languageSchema,
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'MyProfile' });

export type UpdateProfileRequest = z.output<typeof updateProfileSchema>;
export type MyProfile = z.output<typeof myProfileSchema>;

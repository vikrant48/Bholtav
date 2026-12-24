import { z } from 'zod';

/** An optional public value: unset or blank both mean "not configured". */
const optionalPublicId = z
  .string()
  .optional()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed === undefined || trimmed === '' ? undefined : trimmed;
  });

const envSchema = z.object({
  EXPO_PUBLIC_API_URL: z.url(),
  /**
   * Public website address (no trailing path), used for links the app shares (e.g. a listing's
   * product page). Required: a wrong default would send people to the wrong site.
   */
  EXPO_PUBLIC_SITE_URL: z.url(),
  /**
   * Address of the realtime service (apps/realtime, Socket.IO): live chat messages, read receipts
   * and typing. Required, like the API address.
   */
  EXPO_PUBLIC_REALTIME_URL: z.url(),
  /**
   * Google OAuth client IDs (public identifiers, not secrets). The Google button is hidden on a
   * platform whose client ID is missing. The API's GOOGLE_CLIENT_IDS must list the same IDs.
   */
  EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: optionalPublicId,
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: optionalPublicId,
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: optionalPublicId,
  /**
   * EAS project ID (a public identifier), needed for Expo push tokens when the app config has no
   * `extra.eas.projectId`. Without one, push notifications are off (Step 16).
   */
  EXPO_PUBLIC_EAS_PROJECT_ID: optionalPublicId,
  /**
   * Phone OTP sign-in. `false` hides "Continue with phone" until SMS is set up on the API
   * (SMS_PROVIDER=none there). Default: shown.
   */
  EXPO_PUBLIC_PHONE_SIGN_IN: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});

/**
 * Validated public environment. Expo inlines EXPO_PUBLIC_* at bundle time, so each value
 * must be referenced literally (process.env.EXPO_PUBLIC_...).
 */
export const env = envSchema.parse({
  EXPO_PUBLIC_API_URL: process.env.EXPO_PUBLIC_API_URL,
  EXPO_PUBLIC_SITE_URL: process.env.EXPO_PUBLIC_SITE_URL,
  EXPO_PUBLIC_REALTIME_URL: process.env.EXPO_PUBLIC_REALTIME_URL,
  EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID,
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  EXPO_PUBLIC_EAS_PROJECT_ID: process.env.EXPO_PUBLIC_EAS_PROJECT_ID,
  EXPO_PUBLIC_PHONE_SIGN_IN: process.env.EXPO_PUBLIC_PHONE_SIGN_IN,
});

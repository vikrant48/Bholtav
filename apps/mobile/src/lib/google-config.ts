/** Google OAuth client IDs from the environment (public identifiers, not secrets). */
export interface GoogleClientIds {
  android?: string | undefined;
  ios?: string | undefined;
  web?: string | undefined;
}

/** What expo-auth-session's Google provider needs on this platform. */
export interface GoogleAuthConfig {
  androidClientId?: string;
  iosClientId?: string;
  webClientId?: string;
}

/**
 * The Google config for a platform, or null when that platform's client ID is missing (then the
 * "Continue with Google" button is hidden).
 */
export function googleConfigForPlatform(ids: GoogleClientIds, os: string): GoogleAuthConfig | null {
  const web = ids.web === undefined ? {} : { webClientId: ids.web };
  if (os === 'android')
    return ids.android === undefined ? null : { androidClientId: ids.android, ...web };
  if (os === 'ios') return ids.ios === undefined ? null : { iosClientId: ids.ios, ...web };
  return null;
}

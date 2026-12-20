import type { AppOnlyMessageKey } from './app-en';

/** Hindi texts used only by the mobile app. The type makes a missing key a compile error. */
export const appHi: Readonly<Record<AppOnlyMessageKey, string>> = {
  'onboarding.progress': 'चरण {{current}} / {{total}}',
  'profile.photo_preview': 'चुनी गई प्रोफ़ाइल फ़ोटो',
};

/**
 * English texts used only by the mobile app. Shared texts live in @bholtav/i18n; put a text
 * there instead if the website needs it too.
 */
export const appEn = {
  'onboarding.progress': 'Step {{current}} of {{total}}',
  'profile.photo_preview': 'Selected profile photo',
} as const;

export type AppOnlyMessageKey = keyof typeof appEn;

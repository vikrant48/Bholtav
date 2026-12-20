/**
 * Website-only English texts (shared ones live in @bholtav/i18n). Every other language file must
 * have every key here (checked by its type).
 */
export const webEn = {
  'nav.label': 'Main',
  'nav.skip_to_content': 'Skip to main content',
  'common.close': 'Close',
  'account.title': 'Your account',
  'account.signing_out': 'Signing out…',
  'account.deleting': 'Deleting…',
  'profile.photo_preview_alt': 'Preview of your chosen profile photo',
} as const;

export type WebMessageKey = keyof typeof webEn;

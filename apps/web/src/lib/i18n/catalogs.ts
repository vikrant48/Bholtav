import { hasMessage, mergeCatalogs, sharedCatalogs, type MessageKey } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';
import { webEn, type WebMessageKey } from './en';
import { webHi } from './hi';

/**
 * Every text the website shows, per language: the shared catalog plus website-only texts.
 * To add a language: add it to @bholtav/i18n and add a `<code>.ts` next to hi.ts, listed here.
 */
export const webCatalogs = mergeCatalogs(sharedCatalogs, {
  en: webEn,
  hi: webHi,
} satisfies Record<SupportedLanguage, Readonly<Record<WebMessageKey, string>>>);

/** Any key the website can translate. */
export type AppMessageKey = MessageKey | WebMessageKey;

/** True when `key` has text (e.g. a code from an API error or a validation issue). */
export function isKnownMessage(key: string): boolean {
  return hasMessage(webCatalogs, key);
}

/** True when an error code has a `.retry` text with `{{time}}` (new-account limits, Step 19). */
export function hasRetryText(code: string): boolean {
  return isKnownMessage(`${code}.retry`);
}

import { isSupportedLanguage, matchLanguage } from '@bholtav/i18n';
import type { SupportedLanguage } from '@bholtav/validation';

/** Cookie with the language the user chose (read by the server to render the right language). */
export const LANGUAGE_COOKIE = 'bholtav_lang';
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** Language tags from an Accept-Language header, most preferred first (`hi-IN;q=0.9, en` …). */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (header === null || header === undefined || header.trim() === '') return [];
  return header
    .split(',')
    .slice(0, 20)
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params
        .map((param) => param.trim())
        .find((param) => param.startsWith('q='))
        ?.slice(2);
      const weight = q === undefined ? 1 : Number(q);
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag !== '' && entry.tag !== '*' && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.tag);
}

export interface InitialLanguage {
  language: SupportedLanguage;
  /** True when the language came from the user's own choice (the cookie). */
  saved: boolean;
}

/**
 * The language to render a request in: the saved choice, else the browser's languages, else
 * English. (After sign-in, the profile's preferred language replaces a language that was not
 * saved; see ProfileLanguageSync.)
 */
export function pickInitialLanguage(
  cookieValue: string | undefined,
  acceptLanguage: string | null | undefined,
): InitialLanguage {
  if (isSupportedLanguage(cookieValue)) return { language: cookieValue, saved: true };
  return { language: matchLanguage(parseAcceptLanguage(acceptLanguage)), saved: false };
}

/** `Set-Cookie`-style string for document.cookie (not httpOnly: the page writes it). */
export function languageCookie(language: SupportedLanguage, secure: boolean): string {
  return [
    `${LANGUAGE_COOKIE}=${language}`,
    'Path=/',
    `Max-Age=${String(ONE_YEAR_SECONDS)}`,
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

/** Saves the choice in the browser so the server renders the next page in it. */
export function saveLanguageChoice(language: SupportedLanguage): void {
  document.cookie = languageCookie(language, window.location.protocol === 'https:');
}

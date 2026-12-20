import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, type SupportedLanguage } from '@bholtav/validation';

/** A flat map from message key to text. `{{name}}` marks a value filled in at runtime. */
export type Catalog = Readonly<Record<string, string>>;

/** Values for `{{name}}` placeholders. */
export type MessageParams = Readonly<Record<string, string | number>>;

export type Translate = (key: string, params?: MessageParams) => string;

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;

function interpolate(template: string, params: MessageParams | undefined): string {
  if (params === undefined) return template;
  return template.replace(PLACEHOLDER, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Returns `t(key, params)` for one language. A key missing from that language falls back to the
 * default language (English); a key missing everywhere is returned as is, so a bug shows the key
 * rather than an empty label.
 */
export function createTranslator(
  language: SupportedLanguage,
  catalogs: Readonly<Record<SupportedLanguage, Catalog>>,
): Translate {
  const primary = catalogs[language];
  const fallback = catalogs[DEFAULT_LANGUAGE];
  return (key, params) => interpolate(primary[key] ?? fallback[key] ?? key, params);
}

/** Tells whether a key has text in the default language (i.e. can be shown to a user). */
export function hasMessage(
  catalogs: Readonly<Record<SupportedLanguage, Catalog>>,
  key: string,
): boolean {
  return Object.hasOwn(catalogs[DEFAULT_LANGUAGE], key);
}

/** Adds each app's own texts to the shared ones (an app key wins on a clash). */
export function mergeCatalogs(
  ...parts: readonly Readonly<Record<SupportedLanguage, Catalog>>[]
): Record<SupportedLanguage, Catalog> {
  const merged = {} as Record<SupportedLanguage, Catalog>;
  for (const language of SUPPORTED_LANGUAGES) {
    merged[language] = Object.assign({}, ...parts.map((part) => part[language])) as Catalog;
  }
  return merged;
}

/**
 * Picks the first supported language from the user's preferred languages (BCP 47 tags such as
 * `hi-IN` or `en-GB`, most preferred first), or the default language.
 */
export function matchLanguage(tags: readonly string[]): SupportedLanguage {
  for (const tag of tags) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    const found = SUPPORTED_LANGUAGES.find((language) => language === base);
    if (found !== undefined) return found;
  }
  return DEFAULT_LANGUAGE;
}

/** Tells whether a value is a language the app supports (e.g. read from storage or a cookie). */
export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

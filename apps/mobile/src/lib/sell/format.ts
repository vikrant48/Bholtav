import type { LocalizedText } from '@bholtav/api-client';
import {
  type AttributeDefinition,
  type AttributeValue,
  formatInr,
  type InrLocale,
  MAX_LOCALITY_LENGTH,
  paiseToRupees,
  RENEW_WINDOW_DAYS,
  type SupportedLanguage,
} from '@bholtav/validation';

/** Text in the UI language, falling back to English. */
export function localized(text: LocalizedText, language: SupportedLanguage): string {
  return text[language] ?? text.en;
}

const LOCALE_BY_LANGUAGE: Readonly<Record<SupportedLanguage, InrLocale>> = {
  en: 'en-IN',
  hi: 'hi-IN',
};

export function localeOf(language: SupportedLanguage): InrLocale {
  return LOCALE_BY_LANGUAGE[language];
}

export function formatPrice(paise: number, language: SupportedLanguage): string {
  return formatInr(paise, localeOf(language));
}

/** A date such as "20 Dec 2026" (in the UI language). */
export function formatDate(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

/** Paise as the text of a rupees input (`2500000` → `25000`); empty for none. */
export function rupeesText(paise: number | null): string {
  return paise === null ? '' : String(paiseToRupees(paise));
}

/** How a filled-in category field reads in the preview (`8 GB`, `Yes`, `Red, Blue`). */
export function formatDetailValue(
  field: AttributeDefinition,
  value: AttributeValue,
  language: SupportedLanguage,
  yesNo: { yes: string; no: string },
): string {
  switch (field.type) {
    case 'boolean':
      return value === true ? yesNo.yes : yesNo.no;
    case 'select': {
      const option = field.options.find((item) => item.value === value);
      return option === undefined ? String(value) : localized(option.label, language);
    }
    case 'multiselect': {
      const values = Array.isArray(value) ? (value as readonly string[]) : [String(value)];
      return values
        .map((item) => {
          const option = field.options.find((candidate) => candidate.value === item);
          return option === undefined ? item : localized(option.label, language);
        })
        .join(', ');
    }
    case 'number':
    case 'integer': {
      const number =
        typeof value === 'number'
          ? new Intl.NumberFormat(localeOf(language)).format(value)
          : String(value);
      return field.unit === undefined ? number : `${number} ${localized(field.unit, language)}`;
    }
    case 'year':
    case 'text':
      return String(value);
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether "Renew" applies: expired, or live and expiring within the renew window (from the client
 * settings, `listingRenewWindowDays`, Step 20; RENEW_WINDOW_DAYS only while they load).
 */
export function canRenew(
  status: string,
  expiresAt: string | null,
  now: number = Date.now(),
  renewWindowDays: number = RENEW_WINDOW_DAYS,
): boolean {
  if (status === 'expired') return true;
  if (status !== 'active' || expiresAt === null) return false;
  return Date.parse(expiresAt) - now <= renewWindowDays * DAY_MS;
}

/** The part of a reverse-geocoded address shown to buyers: area and city, never the street. */
export interface GeocodedArea {
  readonly district?: string | null;
  readonly subregion?: string | null;
  readonly city?: string | null;
  readonly region?: string | null;
}

/** "Koramangala, Bengaluru" from a reverse-geocoded address; null when nothing usable. */
export function formatLocality(address: GeocodedArea): string | null {
  const parts: string[] = [];
  // Area, then city, then state: the first two that are known.
  for (const part of [address.district, address.city ?? address.subregion, address.region]) {
    const trimmed = part?.trim() ?? '';
    if (trimmed !== '' && !parts.includes(trimmed)) parts.push(trimmed);
    if (parts.length === 2) break;
  }
  const text = parts.join(', ');
  return text === '' ? null : text.slice(0, MAX_LOCALITY_LENGTH);
}

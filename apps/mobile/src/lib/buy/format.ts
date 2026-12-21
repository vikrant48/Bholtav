import { formatDistanceKm, type SupportedLanguage } from '@bholtav/validation';
import type { I18n } from '@/lib/i18n/i18n-context';
import { localeOf } from '@/lib/sell/format';

type Translate = I18n['t'];

/** "800 m", "4.2 km" in the UI language. */
export function distanceText(km: number, language: SupportedLanguage, t: Translate): string {
  const { value, unit } = formatDistanceKm(km);
  const number = new Intl.NumberFormat(localeOf(language), { maximumFractionDigits: 1 }).format(
    value,
  );
  return unit === 'm' ? t('unit.m', { value: number }) : t('unit.km', { value: number });
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', YEAR],
  ['month', MONTH],
  ['week', WEEK],
  ['day', DAY],
  ['hour', HOUR],
  ['minute', MINUTE],
];

/**
 * "2 hours ago", "yesterday", "3 weeks ago" (Intl.RelativeTimeFormat in the UI language). Falls
 * back to a date ("20 Dec 2026") where the JavaScript engine has no RelativeTimeFormat.
 */
export function relativeTime(
  iso: string,
  language: SupportedLanguage,
  now: number = Date.now(),
): string {
  const locale = localeOf(language);
  const time = Date.parse(iso);
  const RelativeTimeFormat = (Intl as Partial<typeof Intl>).RelativeTimeFormat;
  if (RelativeTimeFormat === undefined) {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(time));
  }
  const format = new RelativeTimeFormat(locale, { numeric: 'auto' });
  const seconds = Math.round((time - now) / 1000);
  const elapsed = Math.abs(seconds);
  for (const [unit, size] of UNITS) {
    if (elapsed >= size) return format.format(Math.round(seconds / size), unit);
  }
  return format.format(0, 'minute');
}

/** "Dec 2026" (month and year) in the UI language. */
export function monthYear(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(localeOf(language), { month: 'short', year: 'numeric' }).format(
    new Date(iso),
  );
}

/** A number in the UI language ("1,25,000"). */
export function formatNumber(value: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(localeOf(language)).format(value);
}

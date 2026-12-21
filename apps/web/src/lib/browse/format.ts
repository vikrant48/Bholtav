import { formatDistanceKm, type LocalizedText, type SupportedLanguage } from '@bholtav/validation';
import { intlLocale } from '@/lib/sell/format';

/** A translator for the unit keys (client `t` and the server translator both fit). */
type UnitTranslate = (key: 'unit.km' | 'unit.m', params: { value: string }) => string;

/** `800 m`, `4.2 km`, `35 km` in the UI language. */
export function distanceText(km: number, language: SupportedLanguage, t: UnitTranslate): string {
  const { value, unit } = formatDistanceKm(km);
  const number = new Intl.NumberFormat(intlLocale(language), { maximumFractionDigits: 1 }).format(
    value,
  );
  return t(unit === 'm' ? 'unit.m' : 'unit.km', { value: number });
}

/** A whole number with Indian grouping (`1,20,000`). */
export function formatCount(value: number, language: SupportedLanguage): string {
  return new Intl.NumberFormat(intlLocale(language)).format(value);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `5 minutes ago`, `yesterday`, `3 weeks ago`… (Intl, in the UI language). */
export function relativeTime(
  iso: string,
  language: SupportedLanguage,
  now: Date = new Date(),
): string {
  const format = new Intl.RelativeTimeFormat(intlLocale(language), { numeric: 'auto' });
  const elapsed = Math.max(0, now.getTime() - new Date(iso).getTime());
  if (elapsed < HOUR) return format.format(-Math.max(1, Math.floor(elapsed / MINUTE)), 'minute');
  if (elapsed < DAY) return format.format(-Math.floor(elapsed / HOUR), 'hour');
  if (elapsed < 7 * DAY) return format.format(-Math.floor(elapsed / DAY), 'day');
  if (elapsed < 30 * DAY) return format.format(-Math.floor(elapsed / (7 * DAY)), 'week');
  if (elapsed < 365 * DAY) return format.format(-Math.floor(elapsed / (30 * DAY)), 'month');
  return format.format(-Math.floor(elapsed / (365 * DAY)), 'year');
}

/** `December 2026` (member since). */
export function monthYear(iso: string, language: SupportedLanguage): string {
  return new Intl.DateTimeFormat(intlLocale(language), { month: 'long', year: 'numeric' }).format(
    new Date(iso),
  );
}

/** Text in the UI language, or English when there is no translation. */
export function localizedText(text: LocalizedText, language: SupportedLanguage): string {
  return text[language] ?? text.en;
}

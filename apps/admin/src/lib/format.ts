/*
 * Formatting for the admin panel (English, Indian conventions, times shown in the browser's zone).
 */

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 1234550 paise → "₹12,345.5". */
export function formatPaise(paise: number): string {
  return inr.format(paise / 100);
}

const dateTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** "24 Dec 2026, 3:15 pm"; an invalid value is returned unchanged. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTime.format(date);
}

const dateOnly = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' });

/** "24 Dec 2026". */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateOnly.format(date);
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "3 hours ago" / "in 2 days" relative to `now` ("now" under a minute). */
export function formatRelative(iso: string, now: Date): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return iso;
  const diff = time - now.getTime();
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return relative.format(Math.trunc(diff / ms), unit);
  }
  return 'now';
}

/** 1234 → "1,234". */
export function formatCount(value: number): string {
  return value.toLocaleString('en-IN');
}

/** "snake_case.code" → "Snake case code" for showing enum values. */
export function humanize(value: string): string {
  const text = value
    .replace(/^[a-z_]+\./, '')
    .replace(/[_.]+/g, ' ')
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

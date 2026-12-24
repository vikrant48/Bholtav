import type { NotificationSettings, UpdateNotificationSettingsRequest } from '@bholtav/api-client';
import {
  DEFAULT_TIMEZONE,
  MINUTES_PER_DAY,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
} from '@bholtav/validation';

/** The push switch of each settings category, in the order the settings page lists them. */
export const PUSH_SWITCHES: readonly {
  category: NotificationCategory;
  key: keyof NotificationSettings['push'];
}[] = NOTIFICATION_CATEGORIES.map((category) => ({
  category,
  key: (
    {
      messages: 'messages',
      offers: 'offers',
      saved_searches: 'savedSearches',
      price_drops: 'priceDrops',
      orders: 'orders',
      listings: 'listings',
    } as const
  )[category],
}));

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Minutes after midnight as the value of an `<input type="time">` (`22:00`). */
export function minutesToTime(minutes: number): string {
  const safe = ((Math.trunc(minutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${pad(Math.floor(safe / 60))}:${pad(safe % 60)}`;
}

/** The value of an `<input type="time">` (`HH:MM`, seconds ignored) in minutes, or null. */
export function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * The partial update from the saved settings to the edited ones: only the push switches that
 * changed, and the whole quiet hours block if any part of it changed. Null when nothing changed.
 */
export function settingsChanges(
  saved: NotificationSettings,
  edited: NotificationSettings,
): UpdateNotificationSettingsRequest | null {
  const push: NonNullable<UpdateNotificationSettingsRequest['push']> = {};
  for (const { key } of PUSH_SWITCHES) {
    if (saved.push[key] !== edited.push[key]) push[key] = edited.push[key];
  }
  const a = saved.quietHours;
  const b = edited.quietHours;
  const quietChanged =
    a.enabled !== b.enabled ||
    a.startMinute !== b.startMinute ||
    a.endMinute !== b.endMinute ||
    a.timezone !== b.timezone;
  const changes: UpdateNotificationSettingsRequest = {
    ...(Object.keys(push).length > 0 ? { push } : {}),
    ...(quietChanged ? { quietHours: { ...b } } : {}),
  };
  return Object.keys(changes).length > 0 ? changes : null;
}

/**
 * Time zones for the quiet hours select: every zone this browser knows, always including the
 * current value and the default (Asia/Kolkata).
 */
export function timeZoneOptions(current: string): readonly string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    // Older browsers: only the default and the current zone.
  }
  const all = new Set([DEFAULT_TIMEZONE, current, ...zones]);
  return [...all].sort((x, y) => x.localeCompare(y));
}

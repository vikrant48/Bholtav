import type { Notification } from '@bholtav/api-client';
import { notificationMessage } from '@bholtav/i18n';
import { notificationPath, type SupportedLanguage } from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';

/** How often the unread badge asks the API while the page is visible (also live, see below). */
export const UNREAD_POLL_MS = 60_000;

/** Window event fired after alerts were read, so every badge refreshes at once. */
export const ALERTS_CHANGED_EVENT = 'bholtav:alerts-changed';

export function announceAlertsChanged(): void {
  window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
}

/**
 * The alert's text, built from its type and data (the API never sends sentences). The same texts
 * as the mobile app and the push bodies (`notificationMessage` in @bholtav/i18n).
 */
export function alertText(
  alert: Notification,
  t: I18nContextValue['t'],
  language: SupportedLanguage,
): string {
  const { key, params } = notificationMessage(alert, language);
  return t(key, params);
}

/**
 * Where an alert leads: the chat for offers, the product page for a price drop or a single new
 * match, otherwise saved searches (`notificationPath`, shared with the mobile app). A saved-search
 * alert with several matches opens its saved search instead, which needs its parameters: see
 * AlertsScreen.
 */
export function alertHref(alert: Notification): string {
  return notificationPath(alert);
}

/** Badge text (`99+` above 99) (the API counts up to 1000). */
export function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

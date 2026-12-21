import type { Notification } from '@bholtav/api-client';
import { listingPath, type SupportedLanguage } from '@bholtav/validation';
import type { I18nContextValue } from '@/lib/i18n/I18nProvider';
import { formatPrice } from '@/lib/sell/format';

/** How often the unread badge asks the API while the page is visible. */
export const UNREAD_POLL_MS = 60_000;

/** Window event fired after alerts were read, so every badge refreshes at once. */
export const ALERTS_CHANGED_EVENT = 'bholtav:alerts-changed';

export function announceAlertsChanged(): void {
  window.dispatchEvent(new Event(ALERTS_CHANGED_EVENT));
}

/** The alert's text, built from its type and data (the API never sends sentences). */
export function alertText(
  alert: Notification,
  t: I18nContextValue['t'],
  language: SupportedLanguage,
): string {
  switch (alert.type) {
    case 'saved_search.new_matches':
      return alert.data.count === 1
        ? t('alerts.saved_search_new_match_one', {
            name: alert.data.savedSearchName,
            title: alert.data.firstListingTitle,
          })
        : t('alerts.saved_search_new_matches', {
            count: alert.data.count,
            name: alert.data.savedSearchName,
          });
    case 'favorite.price_drop':
      return t('alerts.price_drop', {
        title: alert.data.listingTitle,
        price: formatPrice(alert.data.pricePaise, language),
        previous: formatPrice(alert.data.previousPricePaise, language),
      });
  }
}

/**
 * Where a price-drop alert leads (the product page). Saved-search alerts open their saved search,
 * which needs its parameters: see AlertsScreen.
 */
export function priceDropHref(alert: Extract<Notification, { type: 'favorite.price_drop' }>) {
  return listingPath({ id: alert.data.listingId, title: alert.data.listingTitle });
}

/** Badge text (`99+` above 99) (the API counts up to 1000). */
export function badgeText(count: number): string {
  return count > 99 ? '99+' : String(count);
}

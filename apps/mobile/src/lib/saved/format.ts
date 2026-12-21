import type { Coordinates, Notification } from '@bholtav/api-client';
import {
  MAX_SAVED_SEARCH_NEW_MATCH_COUNT,
  SAVED_SEARCH_NAME_MAX,
  type SupportedLanguage,
} from '@bholtav/validation';
import { type SearchState, toApiParams } from '@/lib/buy/search-state';
import type { I18n } from '@/lib/i18n/i18n-context';
import { formatPrice } from '@/lib/sell/format';

type Translate = I18n['t'];

/** Cuts a name to the saved-search name limit (by characters, not UTF-16 units). */
function clip(name: string): string {
  const chars = Array.from(name.trim());
  return chars.length <= SAVED_SEARCH_NAME_MAX
    ? chars.join('')
    : `${chars.slice(0, SAVED_SEARCH_NAME_MAX - 1).join('')}…`;
}

/**
 * The name proposed when saving a search: the text and/or the category ("“iphone” in Mobiles"),
 * or "All items".
 */
export function defaultSavedSearchName(
  state: Pick<SearchState, 'q'>,
  categoryName: string | null,
  t: Translate,
): string {
  const query = state.q?.trim();
  const hasQuery = query !== undefined && query !== '';
  if (hasQuery && categoryName !== null) {
    return clip(
      t('savedSearches.default_name.query_in_category', { query, category: categoryName }),
    );
  }
  if (hasQuery) return clip(query);
  if (categoryName !== null) return clip(categoryName);
  return t('savedSearches.default_name.all');
}

/**
 * The parameters a saved search stores: the search as sent to the API (with the location used,
 * so "near me" means the same place later), without the page size and cursor. The sort is kept.
 */
export function savedSearchParams(
  state: SearchState,
  buyerLocation: Coordinates | null,
): Record<string, string> {
  const params = toApiParams(state, buyerLocation);
  delete params['limit'];
  delete params['cursor'];
  return params;
}

/** "3 new" / "99+ new" for a saved search's badge; null without new items. */
export function newCountText(count: number, t: Translate): string | null {
  if (count <= 0) return null;
  return count >= MAX_SAVED_SEARCH_NEW_MATCH_COUNT
    ? t('savedSearches.new_count_max')
    : t('savedSearches.new_count', { count });
}

/** The text of an alert, built from its type and data (the API never sends sentences). */
export function alertText(
  notification: Notification,
  t: Translate,
  language: SupportedLanguage,
): string {
  switch (notification.type) {
    case 'saved_search.new_matches': {
      const { count, savedSearchName, firstListingTitle } = notification.data;
      return count === 1
        ? t('alerts.saved_search_new_match_one', {
            name: savedSearchName,
            title: firstListingTitle,
          })
        : t('alerts.saved_search_new_matches', { count, name: savedSearchName });
    }
    case 'favorite.price_drop': {
      const { listingTitle, pricePaise, previousPricePaise } = notification.data;
      return t('alerts.price_drop', {
        title: listingTitle,
        price: formatPrice(pricePaise, language),
        previous: formatPrice(previousPricePaise, language),
      });
    }
  }
}

/** Where tapping an alert goes. */
export type AlertTarget =
  | { kind: 'saved-search'; savedSearchId: string }
  | { kind: 'listing'; listingId: string; title: string };

export function alertTarget(notification: Notification): AlertTarget {
  switch (notification.type) {
    case 'saved_search.new_matches':
      return { kind: 'saved-search', savedSearchId: notification.data.savedSearchId };
    case 'favorite.price_drop':
      return {
        kind: 'listing',
        listingId: notification.data.listingId,
        title: notification.data.listingTitle,
      };
  }
}

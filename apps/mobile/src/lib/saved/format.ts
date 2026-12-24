import type { Coordinates, Notification } from '@bholtav/api-client';
import { notificationMessage } from '@bholtav/i18n';
import {
  MAX_SAVED_SEARCH_NEW_MATCH_COUNT,
  SAVED_SEARCH_NAME_MAX,
  type SupportedLanguage,
} from '@bholtav/validation';
import { type SearchState, toApiParams } from '@/lib/buy/search-state';
import type { I18n } from '@/lib/i18n/i18n-context';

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

/**
 * The text of an alert, built from its type and data (the API never sends sentences). The same
 * texts as the website and the push bodies (`notificationMessage` in @bholtav/i18n).
 */
export function alertText(
  notification: Notification,
  t: Translate,
  language: SupportedLanguage,
): string {
  const message = notificationMessage(notification, language);
  return t(message.key, message.params);
}

/** Where tapping an alert goes. */
export type AlertTarget =
  | { kind: 'saved-search'; savedSearchId: string }
  | { kind: 'listing'; listingId: string; title: string }
  | { kind: 'chat'; conversationId: string }
  | { kind: 'order'; orderId: string }
  /** The seller's listing was rejected or removed by moderation (Step 19). */
  | { kind: 'my-listings' }
  /** The seller's payout account was activated or needs clarification (Step 20). */
  | { kind: 'payout' };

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
    case 'order.updated':
    case 'review.requested':
    case 'review.received':
      // Order updates and reviews (rate the deal, a review became visible) open the order.
      return { kind: 'order', orderId: notification.data.orderId };
    case 'listing.rejected':
    case 'listing.removed':
      // The reason and what to change are shown in My listings.
      return { kind: 'my-listings' };
    case 'payout.activated':
    case 'payout.needs_clarification':
      // Secure Pay setup: the status, what Razorpay asks for, and the form to send again.
      return { kind: 'payout' };
    default:
      // Offers (and "available again" for backup buyers) open the chat with the offer cards.
      return { kind: 'chat', conversationId: notification.data.conversationId };
  }
}

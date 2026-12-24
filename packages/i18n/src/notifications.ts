import {
  CHAT_MESSAGE_PUSH_TYPE,
  DEFAULT_LANGUAGE,
  formatInr,
  type NotificationContent,
  type OrderNotificationEvent,
  type SupportedLanguage,
} from '@bholtav/validation';
import { sharedCatalogs } from './catalogs.js';
import type { MessageKey } from './en.js';
import { createTranslator, isSupportedLanguage, type MessageParams } from './translator.js';

/*
 * Notification texts (Step 16), shared by the apps (notification center rows) and the worker
 * (push notifications rendered on the server in the recipient's language). Plain TypeScript, no
 * React: safe to use from Node.
 */

/** A message key with its placeholder values. */
export interface LocalizedMessage {
  readonly key: MessageKey;
  readonly params: MessageParams;
}

/** What a chat message push shows instead of the text, for non-text messages. */
export type ChatPushPreview =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image' }
  | { readonly kind: 'offer' };

/** A chat message push (push only, never a notification center row). */
export interface ChatPushContent {
  readonly type: typeof CHAT_MESSAGE_PUSH_TYPE;
  /** The sender's display name. */
  readonly senderName: string;
  /** Unread messages batched into this push (1 or more). */
  readonly count: number;
  /** The latest message (used when `count` is 1). */
  readonly preview: ChatPushPreview;
}

export type PushContent = NotificationContent | ChatPushContent;

/** Notification center text of an `order.updated` row, per event and recipient role. */
const ORDER_ALERT_KEYS: Readonly<
  Record<OrderNotificationEvent, Readonly<Record<'buyer' | 'seller', MessageKey>>>
> = {
  created: { buyer: 'alerts.order.created.buyer', seller: 'alerts.order.created.seller' },
  paid: { buyer: 'alerts.order.paid.buyer', seller: 'alerts.order.paid.seller' },
  handed_over: {
    buyer: 'alerts.order.handed_over.buyer',
    seller: 'alerts.order.handed_over.seller',
  },
  marked_completed: {
    buyer: 'alerts.order.marked_completed.buyer',
    seller: 'alerts.order.marked_completed.seller',
  },
  completed: { buyer: 'alerts.order.completed.buyer', seller: 'alerts.order.completed.seller' },
  disputed: { buyer: 'alerts.order.disputed.buyer', seller: 'alerts.order.disputed.seller' },
  refunded: { buyer: 'alerts.order.refunded.buyer', seller: 'alerts.order.refunded.seller' },
  cancelled: { buyer: 'alerts.order.cancelled.buyer', seller: 'alerts.order.cancelled.seller' },
};

/** Push title of an `order.updated` notification, per event. */
const ORDER_PUSH_TITLE_KEYS: Readonly<Record<OrderNotificationEvent, MessageKey>> = {
  created: 'push.order.created.title',
  paid: 'push.order.paid.title',
  handed_over: 'push.order.handed_over.title',
  marked_completed: 'push.order.marked_completed.title',
  completed: 'push.order.completed.title',
  disputed: 'push.order.disputed.title',
  refunded: 'push.order.refunded.title',
  cancelled: 'push.order.cancelled.title',
};

function inrLocale(language: SupportedLanguage): 'en-IN' | 'hi-IN' {
  return language === 'hi' ? 'hi-IN' : 'en-IN';
}

/**
 * The notification center text of a row (also the body of its push). Prices are formatted for
 * `language`. Never mentions a hidden minimum price or an automatic decline.
 */
export function notificationMessage(
  content: NotificationContent,
  language: SupportedLanguage,
): LocalizedMessage {
  const inr = (paise: number): string => formatInr(paise, inrLocale(language));
  switch (content.type) {
    case 'saved_search.new_matches':
      return content.data.count === 1
        ? {
            key: 'alerts.saved_search_new_match_one',
            params: { name: content.data.savedSearchName, title: content.data.firstListingTitle },
          }
        : {
            key: 'alerts.saved_search_new_matches',
            params: { name: content.data.savedSearchName, count: content.data.count },
          };
    case 'favorite.price_drop':
      return {
        key: 'alerts.price_drop',
        params: {
          title: content.data.listingTitle,
          price: inr(content.data.pricePaise),
          previous: inr(content.data.previousPricePaise),
        },
      };
    case 'offer.listing_available':
      return {
        key: 'alerts.offer.listing_available',
        params: { title: content.data.listingTitle },
      };
    case 'order.updated':
      return {
        key: ORDER_ALERT_KEYS[content.data.event][content.data.role],
        params: { title: content.data.listingTitle },
      };
    case 'review.requested':
      return content.data.otherUserName === null
        ? { key: 'alerts.review.requested_generic', params: { title: content.data.listingTitle } }
        : {
            key: 'alerts.review.requested',
            params: { title: content.data.listingTitle, name: content.data.otherUserName },
          };
    case 'review.received': {
      const params = { title: content.data.listingTitle, rating: content.data.rating };
      return content.data.reviewerName === null
        ? { key: 'alerts.review.received_generic', params }
        : { key: 'alerts.review.received', params: { ...params, name: content.data.reviewerName } };
    }
    // The reason code is shown in My listings (translated there), not in the alert.
    case 'listing.rejected':
      return { key: 'alerts.listing.rejected', params: { title: content.data.listingTitle } };
    case 'listing.removed':
      return { key: 'alerts.listing.removed', params: { title: content.data.listingTitle } };
    // Payout account notices (Step 20): no account details in the text.
    case 'payout.activated':
      return { key: 'alerts.payout.activated', params: {} };
    case 'payout.needs_clarification':
      return { key: 'alerts.payout.needs_clarification', params: {} };
    default:
      break;
  }

  const { data } = content;
  const title = data.listingTitle;
  const range =
    data.minPaise !== undefined && data.maxPaise !== undefined
      ? { min: inr(data.minPaise), max: inr(data.maxPaise) }
      : null;
  const price =
    data.pricePaise !== undefined && data.pricePaise !== null ? inr(data.pricePaise) : null;
  switch (content.type) {
    case 'offer.received':
      return range === null
        ? { key: 'alerts.offer.received', params: { title } }
        : { key: 'alerts.offer.received_range', params: { title, ...range } };
    case 'offer.countered':
      if (data.role === 'buyer') {
        return price === null
          ? { key: 'alerts.offer.countered_by_seller', params: { title } }
          : { key: 'alerts.offer.countered_by_seller_price', params: { title, price } };
      }
      return range === null
        ? { key: 'alerts.offer.countered_by_buyer', params: { title } }
        : { key: 'alerts.offer.countered_by_buyer_range', params: { title, ...range } };
    case 'offer.accepted':
      if (data.role === 'buyer') {
        return price === null
          ? { key: 'alerts.offer.accepted_buyer', params: { title } }
          : { key: 'alerts.offer.accepted_buyer_price', params: { title, price } };
      }
      return price === null
        ? { key: 'alerts.offer.accepted_seller', params: { title } }
        : { key: 'alerts.offer.accepted_seller_price', params: { title, price } };
    case 'offer.declined':
      return { key: 'alerts.offer.declined', params: { title } };
    case 'offer.withdrawn':
      return { key: 'alerts.offer.withdrawn', params: { title } };
    case 'offer.expired':
      return { key: 'alerts.offer.expired', params: { title } };
    case 'offer.reservation_ended':
      return { key: 'alerts.offer.reservation_ended', params: { title } };
  }
}

const PUSH_TITLE_KEYS: Readonly<Record<Exclude<PushContent['type'], 'chat.message'>, MessageKey>> =
  {
    'saved_search.new_matches': 'push.saved_search.new_matches.title',
    'favorite.price_drop': 'push.favorite.price_drop.title',
    'offer.received': 'push.offer.received.title',
    'offer.countered': 'push.offer.countered.title',
    'offer.accepted': 'push.offer.accepted.title',
    'offer.declined': 'push.offer.declined.title',
    'offer.withdrawn': 'push.offer.withdrawn.title',
    'offer.expired': 'push.offer.expired.title',
    'offer.listing_available': 'push.offer.listing_available.title',
    'offer.reservation_ended': 'push.offer.reservation_ended.title',
    'order.updated': 'push.order.updated.title',
    'review.requested': 'push.review.requested.title',
    'review.received': 'push.review.received.title',
    'listing.rejected': 'push.listing.rejected.title',
    'listing.removed': 'push.listing.removed.title',
    'payout.activated': 'push.payout.activated.title',
    'payout.needs_clarification': 'push.payout.needs_clarification.title',
  };

/** Title and body keys of a push notification. */
export function pushMessage(
  content: PushContent,
  language: SupportedLanguage,
): { readonly title: LocalizedMessage; readonly body: LocalizedMessage } {
  if (content.type === CHAT_MESSAGE_PUSH_TYPE) {
    const title: LocalizedMessage = {
      key: 'push.chat.message.title',
      params: { name: content.senderName },
    };
    if (content.count > 1) {
      return {
        title,
        body: { key: 'push.chat.message.body_many', params: { count: content.count } },
      };
    }
    switch (content.preview.kind) {
      case 'text':
        return {
          title,
          body: { key: 'push.chat.message.body', params: { preview: content.preview.text } },
        };
      case 'image':
        return { title, body: { key: 'push.chat.photo', params: {} } };
      case 'offer':
        return { title, body: { key: 'push.chat.offer', params: {} } };
    }
  }
  let title: LocalizedMessage;
  if (content.type === 'saved_search.new_matches') {
    title = { key: PUSH_TITLE_KEYS[content.type], params: { name: content.data.savedSearchName } };
  } else if (content.type === 'order.updated') {
    title = { key: ORDER_PUSH_TITLE_KEYS[content.data.event], params: {} };
  } else {
    title = { key: PUSH_TITLE_KEYS[content.type], params: {} };
  }
  return { title, body: notificationMessage(content, language) };
}

/** The supported language for a stored preference (e.g. `profiles.preferred_language`), or English. */
export function resolveLanguage(language: string | null | undefined): SupportedLanguage {
  if (isSupportedLanguage(language)) return language;
  const base = language?.toLowerCase().split(/[-_]/)[0];
  return isSupportedLanguage(base) ? base : DEFAULT_LANGUAGE;
}

/** Server-safe translation: `language` may be any stored tag (unknown ones fall back to English). */
export function translate(language: string, key: MessageKey, params?: MessageParams): string {
  return createTranslator(resolveLanguage(language), sharedCatalogs)(key, params);
}

/** A push notification's title and body as plain text in the recipient's language. */
export function renderPush(
  language: string,
  content: PushContent,
): { readonly title: string; readonly body: string } {
  const resolved = resolveLanguage(language);
  const t = createTranslator(resolved, sharedCatalogs);
  const { title, body } = pushMessage(content, resolved);
  return { title: t(title.key, title.params), body: t(body.key, body.params) };
}

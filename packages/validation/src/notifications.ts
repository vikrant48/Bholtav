import { ORDER_STATUSES } from '@bholtav/shared-types';
import { z } from 'zod';
import { CHAT_ROLES } from './chat.js';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';
import { ORDER_ROLES, orderPath, PAYOUT_ACCOUNT_STATUSES } from './orders.js';
import { listingPath } from './public-urls.js';

/*
 * Notifications (Steps 13 and 16).
 *
 * - The notification center (the Alerts list): one row per notification, written by the worker;
 *   the clients render it from its `type` and `data` with their own translated texts (the server
 *   never sends sentences in rows).
 * - Push (Step 16, Expo): the worker sends a push for every row and for chat messages (push only,
 *   never a row: user decision), rendered on the server in the recipient's language, subject to
 *   the recipient's `NotificationSettings`.
 *
 * Rows, push texts and push payloads never contain a hidden minimum price, an exact location or a
 * phone number, and never tell a buyer that an offer was declined automatically.
 */

/** Offer notification types whose `data` is `OfferNotificationData`. */
export const OFFER_NOTIFICATION_TYPES = [
  'offer.received',
  'offer.countered',
  'offer.accepted',
  'offer.declined',
  'offer.withdrawn',
  'offer.expired',
  'offer.reservation_ended',
] as const;
export type OfferNotificationType = (typeof OFFER_NOTIFICATION_TYPES)[number];

/** Seller alerts about moderation of their listing (Step 19): `ListingModerationNotificationData`. */
export const LISTING_MODERATION_NOTIFICATION_TYPES = [
  'listing.rejected',
  'listing.removed',
] as const;
export type ListingModerationNotificationType =
  (typeof LISTING_MODERATION_NOTIFICATION_TYPES)[number];

/**
 * Seller notices about their Secure Pay payout account (Step 20): activated (Secure Pay can be
 * switched on), or Razorpay needs details clarified (the seller can resubmit the KYC form).
 * `data` is `PayoutNotificationData`.
 */
export const PAYOUT_NOTIFICATION_TYPES = [
  'payout.activated',
  'payout.needs_clarification',
] as const;
export type PayoutNotificationType = (typeof PAYOUT_NOTIFICATION_TYPES)[number];

/** Types of notification center rows. */
export const NOTIFICATION_TYPES = [
  'saved_search.new_matches',
  'favorite.price_drop',
  ...OFFER_NOTIFICATION_TYPES,
  'offer.listing_available',
  'order.updated',
  'review.requested',
  'review.received',
  ...LISTING_MODERATION_NOTIFICATION_TYPES,
  ...PAYOUT_NOTIFICATION_TYPES,
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** A chat message push (never a notification center row). */
export const CHAT_MESSAGE_PUSH_TYPE = 'chat.message';
/** Everything that can be pushed. */
export const PUSH_TYPES = [...NOTIFICATION_TYPES, CHAT_MESSAGE_PUSH_TYPE] as const;
export type PushType = (typeof PUSH_TYPES)[number];

/** Alerts are kept (and listed) for this many days. */
export const NOTIFICATION_RETENTION_DAYS = 90;
/** Listing IDs carried by a "new matches" alert (the newest ones). */
export const MAX_NOTIFICATION_LISTING_IDS = 5;
/** Most alert IDs in one "mark as read" request. */
export const MAX_MARK_READ_IDS = 100;

const timestampSchema = z.iso.datetime({ offset: true });

/** `data` of `saved_search.new_matches`: "3 new items for “Phones in Pune”". */
export const savedSearchNewMatchesDataSchema = z.object({
  savedSearchId: z.uuid(),
  savedSearchName: z.string(),
  /** New matching listings in this alert (1 or more). */
  count: z.number().int().positive(),
  /** The newest of them (at most MAX_NOTIFICATION_LISTING_IDS). */
  listingIds: z.array(z.uuid()).max(MAX_NOTIFICATION_LISTING_IDS),
  firstListingTitle: z.string(),
});
export type SavedSearchNewMatchesData = z.output<typeof savedSearchNewMatchesDataSchema>;

/** `data` of `favorite.price_drop`: "<title> is now ₹X (was ₹Y)". */
export const favoritePriceDropDataSchema = z.object({
  listingId: z.uuid(),
  listingTitle: z.string(),
  /** The price the user knew: at save, or of the previous price-drop alert (paise). */
  previousPricePaise: z.number().int().positive(),
  pricePaise: z.number().int().positive(),
});
export type FavoritePriceDropData = z.output<typeof favoritePriceDropDataSchema>;

const paiseSchema = z.number().int().positive();

/**
 * `data` of the `offer.*` types (except `offer.listing_available`). `role` is the recipient's role
 * in the negotiation. `pricePaise`: the counter price (`offer.countered`) or the agreed price
 * (`offer.accepted`). `minPaise`/`maxPaise`: the buyer's range, only in notifications to the
 * seller. Never the hidden minimum price, and never a decline reason.
 */
export const offerNotificationDataSchema = z.object({
  negotiationId: z.uuid(),
  conversationId: z.uuid(),
  listingId: z.uuid(),
  listingTitle: z.string(),
  role: z.enum(CHAT_ROLES),
  pricePaise: paiseSchema.nullable().optional(),
  minPaise: paiseSchema.optional(),
  maxPaise: paiseSchema.optional(),
});
export type OfferNotificationData = z.output<typeof offerNotificationDataSchema>;

/** `data` of `offer.listing_available`: to a backup buyer, the reservation ended. */
export const offerListingAvailableDataSchema = z.object({
  listingId: z.uuid(),
  listingTitle: z.string(),
  conversationId: z.uuid(),
});
export type OfferListingAvailableData = z.output<typeof offerListingAvailableDataSchema>;

/** What happened to an order (`order.updated` notifications, one per `order.*` outbox event). */
export const ORDER_NOTIFICATION_EVENTS = [
  'created',
  'paid',
  'handed_over',
  'marked_completed',
  'completed',
  'disputed',
  'refunded',
  'cancelled',
] as const;
export type OrderNotificationEvent = (typeof ORDER_NOTIFICATION_EVENTS)[number];

/**
 * `data` of `order.updated` (Step 17): the order's status after the change, what happened, and the
 * recipient's role in the order. Never amounts the recipient may not see or payment details.
 */
export const orderUpdatedDataSchema = z.object({
  orderId: z.uuid(),
  listingId: z.uuid(),
  listingTitle: z.string(),
  status: z.enum(ORDER_STATUSES),
  event: z.enum(ORDER_NOTIFICATION_EVENTS),
  role: z.enum(ORDER_ROLES),
});
export type OrderUpdatedData = z.output<typeof orderUpdatedDataSchema>;

/** `data` of `review.requested` (Step 18): the order was completed, please rate the other side. */
export const reviewRequestedDataSchema = z.object({
  orderId: z.uuid(),
  listingTitle: z.string(),
  /** The other side's public name (null: deleted account). */
  otherUserName: z.string().nullable(),
});
export type ReviewRequestedData = z.output<typeof reviewRequestedDataSchema>;

/** `data` of `review.received` (Step 18): a review of the recipient is now visible. */
export const reviewReceivedDataSchema = z.object({
  orderId: z.uuid(),
  listingTitle: z.string(),
  /** The reviewer's public name (null: deleted account). */
  reviewerName: z.string().nullable(),
  rating: z.number().int().min(1).max(5),
});
export type ReviewReceivedData = z.output<typeof reviewReceivedDataSchema>;

/**
 * `data` of `listing.rejected` / `listing.removed` (Step 19): moderation rejected or removed the
 * seller's listing. `reason` is the category-level code the seller sees (`moderation.*`), never the
 * matched word or detection scores.
 */
export const listingModerationNotificationDataSchema = z.object({
  listingId: z.uuid(),
  listingTitle: z.string(),
  reason: z.string(),
});
export type ListingModerationNotificationData = z.output<
  typeof listingModerationNotificationDataSchema
>;

/**
 * `data` of `payout.activated` / `payout.needs_clarification` (Step 20): the account status after
 * the change, and for `needs_clarification` the fields Razorpay asks about (field names only, never
 * the values: no PAN, bank account or contact details).
 */
export const payoutNotificationDataSchema = z.object({
  status: z.enum(PAYOUT_ACCOUNT_STATUSES),
  fields: z.array(z.string().max(100)).max(20),
});
export type PayoutNotificationData = z.output<typeof payoutNotificationDataSchema>;

/** The `{ type, data }` part of a notification, as the worker writes it. */
export const notificationContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('saved_search.new_matches'), data: savedSearchNewMatchesDataSchema }),
  z.object({ type: z.literal('favorite.price_drop'), data: favoritePriceDropDataSchema }),
  z.object({ type: z.enum(OFFER_NOTIFICATION_TYPES), data: offerNotificationDataSchema }),
  z.object({ type: z.literal('offer.listing_available'), data: offerListingAvailableDataSchema }),
  z.object({ type: z.literal('order.updated'), data: orderUpdatedDataSchema }),
  z.object({ type: z.literal('review.requested'), data: reviewRequestedDataSchema }),
  z.object({ type: z.literal('review.received'), data: reviewReceivedDataSchema }),
  z.object({
    type: z.enum(LISTING_MODERATION_NOTIFICATION_TYPES),
    data: listingModerationNotificationDataSchema,
  }),
  z.object({ type: z.enum(PAYOUT_NOTIFICATION_TYPES), data: payoutNotificationDataSchema }),
]);
export type NotificationContent = z.output<typeof notificationContentSchema>;

const notificationBase = {
  id: z.uuid(),
  readAt: timestampSchema.nullable(),
  createdAt: timestampSchema,
};

export const notificationSchema = z
  .discriminatedUnion('type', [
    z.object({
      ...notificationBase,
      type: z.literal('saved_search.new_matches'),
      data: savedSearchNewMatchesDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.literal('favorite.price_drop'),
      data: favoritePriceDropDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.enum(OFFER_NOTIFICATION_TYPES),
      data: offerNotificationDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.literal('offer.listing_available'),
      data: offerListingAvailableDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.literal('order.updated'),
      data: orderUpdatedDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.literal('review.requested'),
      data: reviewRequestedDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.literal('review.received'),
      data: reviewReceivedDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.enum(LISTING_MODERATION_NOTIFICATION_TYPES),
      data: listingModerationNotificationDataSchema,
    }),
    z.object({
      ...notificationBase,
      type: z.enum(PAYOUT_NOTIFICATION_TYPES),
      data: payoutNotificationDataSchema,
    }),
  ])
  .meta({ id: 'Notification' });
export type Notification = z.output<typeof notificationSchema>;

/** GET /v1/me/notifications query. */
export const notificationsQuerySchema = paginationQuerySchema;
export type NotificationsQuery = z.output<typeof notificationsQuerySchema>;

/** GET /v1/me/notifications: newest first, within NOTIFICATION_RETENTION_DAYS. */
export const notificationsPageSchema = cursorPageSchema(notificationSchema)
  .extend({ unreadCount: z.number().int().nonnegative() })
  .meta({ id: 'NotificationsPage' });
export type NotificationsPage = z.output<typeof notificationsPageSchema>;

/** GET /v1/me/notifications/unread-count. */
export const unreadCountSchema = z
  .object({ unreadCount: z.number().int().nonnegative() })
  .meta({ id: 'UnreadCount' });
export type UnreadCount = z.output<typeof unreadCountSchema>;

/** POST /v1/me/notifications/read: `{ ids }` or `{ all: true }` (exactly one). */
export const markNotificationsReadSchema = z
  .strictObject(
    {
      ids: z
        .array(z.uuid({ error: ValidationMessage.Invalid }), { error: ValidationMessage.Invalid })
        .min(1, { error: ValidationMessage.Invalid })
        .max(MAX_MARK_READ_IDS, { error: ValidationMessage.Invalid })
        .optional(),
      all: z.literal(true, { error: ValidationMessage.Invalid }).optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => (value.ids === undefined) !== (value.all === undefined), {
    error: ValidationMessage.Invalid,
  });
export type MarkNotificationsReadRequest = z.output<typeof markNotificationsReadSchema>;

// ---- Categories and settings (Step 16) -----------------------------------------------------------

/** One push switch per category in the notification settings. */
export const NOTIFICATION_CATEGORIES = [
  'messages',
  'offers',
  'saved_searches',
  'price_drops',
  'orders',
  'listings',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** The settings category of a push type. */
export function notificationCategoryOf(type: PushType): NotificationCategory {
  if (type === CHAT_MESSAGE_PUSH_TYPE) return 'messages';
  if (type === 'saved_search.new_matches') return 'saved_searches';
  if (type === 'favorite.price_drop') return 'price_drops';
  if (
    type === 'order.updated' ||
    type === 'review.requested' ||
    type === 'review.received' ||
    type === 'payout.activated' ||
    type === 'payout.needs_clarification'
  ) {
    return 'orders';
  }
  if (type === 'listing.rejected' || type === 'listing.removed') return 'listings';
  return 'offers';
}

/**
 * Android notification channels (created by the mobile app; the worker sets `channelId`). Saved
 * search, price-drop and listing moderation alerts share the "alerts" channel.
 */
export const PUSH_CHANNELS = ['messages', 'offers', 'alerts', 'orders'] as const;
export type PushChannel = (typeof PUSH_CHANNELS)[number];

export function pushChannelOf(category: NotificationCategory): PushChannel {
  switch (category) {
    case 'messages':
      return 'messages';
    case 'offers':
      return 'offers';
    case 'orders':
      return 'orders';
    case 'saved_searches':
    case 'price_drops':
    case 'listings':
      return 'alerts';
  }
}

/** Minutes in a day: quiet hour bounds are minutes after local midnight, 0 to 1439. */
export const MINUTES_PER_DAY = 1440;
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const MAX_TIMEZONE_LENGTH = 64;

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(timeZone: string): Intl.DateTimeFormat | null {
  const cached = zoneFormatters.get(timeZone);
  if (cached !== undefined) return cached;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    zoneFormatters.set(timeZone, formatter);
    return formatter;
  } catch {
    return null;
  }
}

/** Tells whether `value` is a time zone this runtime knows (an IANA name such as `Asia/Kolkata`). */
export function isValidTimeZone(value: string): boolean {
  return value.length > 0 && value.length <= MAX_TIMEZONE_LENGTH && zoneFormatter(value) !== null;
}

const minuteOfDaySchema = z
  .number({ error: ValidationMessage.QuietHoursInvalid })
  .int({ error: ValidationMessage.QuietHoursInvalid })
  .min(0, { error: ValidationMessage.QuietHoursInvalid })
  .max(MINUTES_PER_DAY - 1, { error: ValidationMessage.QuietHoursInvalid });

const timezoneSchema = z
  .string({ error: ValidationMessage.TimezoneInvalid })
  .refine(isValidTimeZone, { error: ValidationMessage.TimezoneInvalid });

export const quietHoursSchema = z
  .strictObject(
    {
      enabled: z.boolean({ error: ValidationMessage.Invalid }),
      /** Start of the window, minutes after local midnight (inclusive). */
      startMinute: minuteOfDaySchema,
      /** End of the window, minutes after local midnight (exclusive); may be before the start. */
      endMinute: minuteOfDaySchema,
      timezone: timezoneSchema,
    },
    { error: ValidationMessage.Invalid },
  )
  .refine((value) => value.startMinute !== value.endMinute, {
    error: ValidationMessage.QuietHoursInvalid,
    path: ['endMinute'],
  })
  .meta({ id: 'QuietHours' });
export type QuietHours = z.output<typeof quietHoursSchema>;

const pushSwitchesShape = {
  messages: z.boolean({ error: ValidationMessage.Invalid }),
  offers: z.boolean({ error: ValidationMessage.Invalid }),
  savedSearches: z.boolean({ error: ValidationMessage.Invalid }),
  priceDrops: z.boolean({ error: ValidationMessage.Invalid }),
  orders: z.boolean({ error: ValidationMessage.Invalid }),
  /** Moderation alerts about the user's own listings (Step 19). */
  listings: z.boolean({ error: ValidationMessage.Invalid }),
};

/** GET/PUT /v1/me/notification-settings response. */
export const notificationSettingsSchema = z
  .object({
    /** Push per category. The notification center always shows every row. */
    push: z.object(pushSwitchesShape),
    /** While on, pushes inside the window are not sent (not delayed). */
    quietHours: quietHoursSchema,
  })
  .meta({ id: 'NotificationSettings' });
export type NotificationSettings = z.output<typeof notificationSettingsSchema>;
export type PushSwitches = NotificationSettings['push'];

/** Settings of a user who never changed them (user decision: quiet hours off, 22:00–08:00). */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = Object.freeze({
  push: Object.freeze({
    messages: true,
    offers: true,
    savedSearches: true,
    priceDrops: true,
    orders: true,
    listings: true,
  }),
  quietHours: Object.freeze({
    enabled: false,
    startMinute: 22 * 60,
    endMinute: 8 * 60,
    timezone: DEFAULT_TIMEZONE,
  }),
});

/** PUT /v1/me/notification-settings: any push switches, and/or the whole quiet hours block. */
export const updateNotificationSettingsSchema = z
  .strictObject(
    {
      push: z
        .strictObject(pushSwitchesShape, { error: ValidationMessage.Invalid })
        .partial()
        .optional(),
      quietHours: quietHoursSchema.optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'UpdateNotificationSettingsRequest' });
export type UpdateNotificationSettingsRequest = z.output<typeof updateNotificationSettingsSchema>;

const PUSH_SWITCH_OF: Readonly<Record<NotificationCategory, keyof PushSwitches>> = {
  messages: 'messages',
  offers: 'offers',
  saved_searches: 'savedSearches',
  price_drops: 'priceDrops',
  orders: 'orders',
  listings: 'listings',
};

/** Tells whether the user wants pushes of this category. */
export function isPushCategoryEnabled(
  settings: NotificationSettings,
  category: NotificationCategory,
): boolean {
  return settings.push[PUSH_SWITCH_OF[category]];
}

/** Minutes after local midnight of `instant` in `timeZone` (the default zone if it is unknown). */
export function minuteOfDayIn(instant: Date, timeZone: string): number {
  const formatter = zoneFormatter(timeZone) ?? zoneFormatter(DEFAULT_TIMEZONE);
  if (formatter === null) return instant.getUTCHours() * 60 + instant.getUTCMinutes();
  let hour = 0;
  let minute = 0;
  for (const part of formatter.formatToParts(instant)) {
    if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return hour * 60 + minute;
}

/**
 * Tells whether `now` falls inside the user's quiet hours: `[startMinute, endMinute)` of the local
 * day in `timezone`. A window whose end is before its start crosses midnight (22:00–08:00).
 */
export function isWithinQuietHours(now: Date, quietHours: QuietHours): boolean {
  if (!quietHours.enabled || quietHours.startMinute === quietHours.endMinute) return false;
  const minute = minuteOfDayIn(now, quietHours.timezone);
  const { startMinute: start, endMinute: end } = quietHours;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

// ---- Push tokens and payloads (Step 16) -----------------------------------------------------------

/** Longest push token stored (`devices.push_token`). */
export const MAX_PUSH_TOKEN_LENGTH = 255;
const EXPO_PUSH_TOKEN = /^Expo(?:nent)?PushToken\[[^\]\s]+\]$/;

/** Tells whether `token` looks like an Expo push token (`ExponentPushToken[…]`). */
export function isExpoPushToken(token: string): boolean {
  return token.length <= MAX_PUSH_TOKEN_LENGTH && EXPO_PUSH_TOKEN.test(token);
}

/** PUT /v1/me/devices/current/push-token. */
export const registerPushTokenSchema = z
  .strictObject(
    {
      token: z
        .string({ error: ValidationMessage.PushTokenInvalid })
        .refine(isExpoPushToken, { error: ValidationMessage.PushTokenInvalid }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'RegisterPushTokenRequest' });
export type RegisterPushTokenRequest = z.output<typeof registerPushTokenSchema>;

export const NotificationErrorCode = {
  /** The push token was refused (not an Expo push token). */
  InvalidPushToken: 'notification.invalid_push_token',
  /** The caller's current device is signed out or removed. */
  DeviceNotFound: 'notification.device_not_found',
} as const;
export type NotificationErrorCode =
  (typeof NotificationErrorCode)[keyof typeof NotificationErrorCode];

/** Longest in-app path a push can carry. */
export const MAX_PUSH_URL_LENGTH = 512;

/** An in-app path (`/chats/…`, `/item/…`): one leading slash, no scheme, host or backslash. */
const inAppPathSchema = z
  .string()
  .max(MAX_PUSH_URL_LENGTH)
  .regex(/^\/(?![/\\])[^\s\\]*$/);

/**
 * `data` of every push (the apps validate it before acting on a tap). `url` is the in-app path to
 * open. `conversationId` is set for chat and offer pushes, so the app can hide a banner for the
 * chat that is open.
 */
export const pushDataSchema = z
  .object({
    type: z.enum(PUSH_TYPES),
    url: inAppPathSchema,
    notificationId: z.uuid().optional(),
    conversationId: z.uuid().optional(),
  })
  .meta({ id: 'PushData' });
export type PushData = z.output<typeof pushDataSchema>;

/** The seller's "My listings" screen (the same path in the website and the mobile app). */
export const MY_LISTINGS_PATH = '/my-listings';

/**
 * The seller's Secure Pay / payout account (KYC) screen. The website page is
 * `/settings/secure-pay`; the mobile app maps this path to its payout screen.
 */
export const PAYOUT_SETTINGS_PATH = '/settings/secure-pay';

/** The chat screen path of a conversation. */
export function conversationPath(conversationId: string): string {
  return `/chats/${conversationId}`;
}

/**
 * The in-app path a notification opens (the same in the website and the mobile app): the chat
 * for offers, the order screen for orders and reviews, My listings for moderation alerts, the
 * payout account screen for payout notices, the item
 * for a price drop or a single new match, saved searches otherwise.
 */
export function notificationPath(content: NotificationContent): string {
  switch (content.type) {
    case 'saved_search.new_matches': {
      const [first] = content.data.listingIds;
      return content.data.count === 1 && first !== undefined
        ? listingPath({ id: first, title: content.data.firstListingTitle })
        : '/saved-searches';
    }
    case 'favorite.price_drop':
      return listingPath({ id: content.data.listingId, title: content.data.listingTitle });
    case 'order.updated':
    case 'review.requested':
    case 'review.received':
      return orderPath(content.data.orderId);
    case 'listing.rejected':
    case 'listing.removed':
      return MY_LISTINGS_PATH;
    case 'payout.activated':
    case 'payout.needs_clarification':
      return PAYOUT_SETTINGS_PATH;
    default:
      return conversationPath(content.data.conversationId);
  }
}

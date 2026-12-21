import { z } from 'zod';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';

/*
 * In-app alerts (Step 13). Each alert is a row the worker writes; the clients render it from its
 * `type` and `data` with their own translated texts (the server never sends sentences). Step 16
 * adds push notifications for the same rows.
 */

/** Alert types. */
export const NOTIFICATION_TYPES = ['saved_search.new_matches', 'favorite.price_drop'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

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

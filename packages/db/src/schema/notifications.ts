import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import type { NotificationType } from '@bholtav/validation';
import { timestamptz } from './columns.js';

/**
 * Notification types (`NOTIFICATION_TYPES` in @bholtav/validation; the `notifications_type_check`
 * constraint lists the same values). Chat messages are push only (user decision): never a row.
 */
export const NOTIFICATION_TYPE_VALUES = [
  'saved_search.new_matches',
  'favorite.price_drop',
  'offer.received',
  'offer.countered',
  'offer.accepted',
  'offer.declined',
  'offer.withdrawn',
  'offer.expired',
  'offer.listing_available',
  'offer.reservation_ended',
  'order.updated',
  'review.requested',
  'review.received',
  'listing.rejected',
  'listing.removed',
  'payout.activated',
  'payout.needs_clarification',
] as const;
export type NotificationTypeValue = (typeof NOTIFICATION_TYPE_VALUES)[number];

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type MustBeTrue<T extends true> = T;
/** Fails to compile if the database list and the API contract (`NotificationType`) differ. */
export type NotificationTypesInSync = MustBeTrue<Same<NotificationTypeValue, NotificationType>>;

/**
 * In-app alerts (Step 13): one row per alert, shown in the user's Alerts list (the notification
 * center). Step 16 added the offer and order types (Step 18 the review types, Step 19 the listing
 * moderation types, Step 20 the payout account types) and sends a push
 * notification for each row (apps/worker/src/notifications), subject to `notification_settings`. `data` holds the values the
 * clients render with their own translated texts (`notificationSchema` in @bholtav/validation): never sentences.
 *
 * Partitioned by month on `created_at` like audit_logs (brief §4): the migration creates the table
 * with `PARTITION BY RANGE (created_at)`, a default partition and monthly partitions; the worker's
 * maintenance job creates upcoming months. Reads always filter on `created_at` (retention window),
 * so only recent partitions are scanned; partitions older than NOTIFICATION_RETENTION_DAYS are
 * dropped (`dropExpiredPartitions`). `user_id` has no foreign key, like audit_logs: account
 * deletion removes the user's rows explicitly.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id')
      .notNull()
      .default(sql`uuid_generate_v7()`),
    userId: uuid('user_id').notNull(),
    type: text('type').$type<NotificationTypeValue>().notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    readAt: timestamptz('read_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // The partition key must be part of the primary key.
    primaryKey({ name: 'notifications_pkey', columns: [t.id, t.createdAt] }),
    // The Alerts list: newest first, keyset paging on (created_at, id).
    index('notifications_user_created_at_idx').on(t.userId, t.createdAt.desc(), t.id.desc()),
    // Unread count.
    index('notifications_unread_idx')
      .on(t.userId)
      .where(sql`${t.readAt} IS NULL`),
    check(
      'notifications_type_check',
      sql`${t.type} IN (${sql.raw(NOTIFICATION_TYPE_VALUES.map((type) => `'${type}'`).join(', '))})`,
    ),
    check('notifications_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

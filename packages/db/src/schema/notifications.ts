import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';

/** Notification types (the `notifications_type_check` constraint lists the same values). */
export type NotificationTypeValue = 'saved_search.new_matches' | 'favorite.price_drop';

/**
 * In-app alerts (Step 13): one row per alert, shown in the user's Alerts list. Step 16 sends push
 * notifications for the same rows. `data` holds the values the clients render with their own
 * translated texts (`notificationSchema` in @bholtav/validation): never sentences.
 *
 * Partitioned by month on `created_at` like audit_logs (brief §4): the migration creates the table
 * with `PARTITION BY RANGE (created_at)`, a default partition and monthly partitions; the worker's
 * maintenance job creates upcoming months. Reads always filter on `created_at` (retention window),
 * so only recent partitions are scanned. `user_id` has no foreign key, like audit_logs: account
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
      sql`${t.type} IN ('saved_search.new_matches', 'favorite.price_drop')`,
    ),
    check('notifications_data_check', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

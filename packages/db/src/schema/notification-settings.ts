import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, smallint, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { users } from './users.js';

/**
 * Push notification settings (Step 16), one row per user. A missing row means every default
 * (`DEFAULT_NOTIFICATION_SETTINGS` in @bholtav/validation): the API creates the row on the first
 * change. One switch per notification category; the in-app Alerts list is not affected by them.
 *
 * Quiet hours (user decision: off by default): while on, pushes in the window
 * `[quiet_start_minute, quiet_end_minute)` of the user's local day (minutes after midnight in
 * `timezone`, an IANA zone) are not sent at all (not delayed). The window may cross midnight.
 */
export const notificationSettings = pgTable(
  'notification_settings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    pushMessages: boolean('push_messages').notNull().default(true),
    pushOffers: boolean('push_offers').notNull().default(true),
    pushSavedSearches: boolean('push_saved_searches').notNull().default(true),
    pushPriceDrops: boolean('push_price_drops').notNull().default(true),
    pushOrders: boolean('push_orders').notNull().default(true),
    /** Moderation alerts about the user's own listings (Step 19). */
    pushListings: boolean('push_listings').notNull().default(true),
    quietHoursEnabled: boolean('quiet_hours_enabled').notNull().default(false),
    /** 22:00 */
    quietStartMinute: smallint('quiet_start_minute').notNull().default(1320),
    /** 08:00 */
    quietEndMinute: smallint('quiet_end_minute').notNull().default(480),
    timezone: text('timezone').notNull().default('Asia/Kolkata'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'notification_settings_quiet_minutes_check',
      sql`${t.quietStartMinute} BETWEEN 0 AND 1439 AND ${t.quietEndMinute} BETWEEN 0 AND 1439
        AND ${t.quietStartMinute} <> ${t.quietEndMinute}`,
    ),
    check('notification_settings_timezone_check', sql`char_length(${t.timezone}) BETWEEN 1 AND 64`),
  ],
);

export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
export type NewNotificationSettingsRow = typeof notificationSettings.$inferInsert;

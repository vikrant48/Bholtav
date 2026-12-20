import { sql } from 'drizzle-orm';
import { check, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { timestamptz, uuidV7PrimaryKey } from './columns.js';
import { devicePlatformEnum } from './enums.js';
import { users } from './users.js';

/**
 * A signed-in app installation or browser. Refresh tokens belong to a device, so signing out one
 * device (or revoking it) never affects the others.
 */
export const devices = pgTable(
  'devices',
  {
    id: uuidV7PrimaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Random ID the client generates once per installation and keeps in secure storage. */
    installationId: text('installation_id').notNull(),
    platform: devicePlatformEnum('platform').notNull(),
    /** Device model or browser name, shown in "your devices". */
    name: text('name'),
    appVersion: text('app_version'),
    /** Expo push token for notifications. */
    pushToken: text('push_token'),
    pushTokenUpdatedAt: timestamptz('push_token_updated_at'),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Set when the user signs out of this device or removes it. */
    revokedAt: timestamptz('revoked_at'),
  },
  (t) => [
    // Also serves lookups by user_id (leading column).
    unique('devices_user_installation_key').on(t.userId, t.installationId),
    // A push token identifies one installation: it can be active for one account at a time.
    uniqueIndex('devices_active_push_token_key')
      .on(t.pushToken)
      .where(sql`${t.revokedAt} IS NULL AND ${t.pushToken} IS NOT NULL`),
    check('devices_installation_id_check', sql`char_length(${t.installationId}) BETWEEN 8 AND 128`),
    check('devices_name_check', sql`char_length(${t.name}) <= 100`),
    check('devices_app_version_check', sql`char_length(${t.appVersion}) <= 32`),
    check('devices_push_token_check', sql`char_length(${t.pushToken}) <= 255`),
  ],
);

export type Device = typeof devices.$inferSelect;
export type NewDevice = typeof devices.$inferInsert;

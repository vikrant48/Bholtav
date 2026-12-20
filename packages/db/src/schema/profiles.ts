import { sql } from 'drizzle-orm';
import { check, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { auditTimestamps, geographyPoint } from './columns.js';
import { users } from './users.js';

/**
 * Public-facing profile, created during profile setup after the first sign-in.
 * `defaultLocation` is the exact point the user chose and is private: other users only ever see an
 * approximate area (computed at read time) or `defaultLocality`.
 */
export const profiles = pgTable(
  'profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    /** Object key of the avatar in the media bucket (media records arrive in Step 7). */
    avatarKey: text('avatar_key'),
    defaultLocation: geographyPoint('default_location'),
    /** Human-readable area for the default location, e.g. "Andheri West, Mumbai". */
    defaultLocality: text('default_locality'),
    /** UI language as a BCP 47 tag: `en`, `hi`, later more Indian languages. */
    preferredLanguage: text('preferred_language').notNull().default('en'),
    ...auditTimestamps(),
  },
  (t) => [
    check(
      'profiles_display_name_check',
      sql`char_length(btrim(${t.displayName})) BETWEEN 1 AND 60 AND ${t.displayName} = btrim(${t.displayName})`,
    ),
    check('profiles_avatar_key_check', sql`char_length(${t.avatarKey}) BETWEEN 1 AND 512`),
    check('profiles_default_locality_check', sql`char_length(${t.defaultLocality}) <= 120`),
    check(
      'profiles_preferred_language_check',
      sql`${t.preferredLanguage} ~ '^[a-z]{2,3}(-[A-Z]{2})?$'`,
    ),
  ],
);

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;

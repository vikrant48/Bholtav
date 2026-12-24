import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { auditTimestamps, geographyPoint } from './columns.js';
import { media } from './media.js';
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
    /** Profile photo: a `ready` media item with purpose `avatar` owned by this user. */
    avatarMediaId: uuid('avatar_media_id').references(() => media.id, { onDelete: 'set null' }),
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
    check('profiles_default_locality_check', sql`char_length(${t.defaultLocality}) <= 120`),
    check(
      'profiles_preferred_language_check',
      sql`${t.preferredLanguage} ~ '^[a-z]{2,3}(-[A-Z]{2})?$'`,
    ),
    // Admin user search by display name prefix (Step 20).
    index('profiles_display_name_prefix_idx').using(
      'btree',
      sql`lower(${t.displayName}) text_pattern_ops`,
    ),
  ],
);

export type Profile = typeof profiles.$inferSelect;
export type NewProfile = typeof profiles.$inferInsert;

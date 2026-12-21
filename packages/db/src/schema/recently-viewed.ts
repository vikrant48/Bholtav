import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { listings } from './listings.js';
import { users } from './users.js';

/**
 * Listings a user opened recently (Step 13), stored on the account so every device shows the same
 * list. The API keeps the newest RECENTLY_VIEWED_LIMIT rows per user; the worker deletes rows older
 * than RECENTLY_VIEWED_RETENTION_DAYS. The user can clear it; account deletion removes it.
 */
export const recentlyViewed = pgTable(
  'recently_viewed',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    viewedAt: timestamptz('viewed_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'recently_viewed_pkey', columns: [t.userId, t.listingId] }),
    index('recently_viewed_user_viewed_at_idx').on(t.userId, t.viewedAt.desc()),
    // Deleting a listing (a draft) checks this table.
    index('recently_viewed_listing_id_idx').on(t.listingId),
    // Daily clean-up of old rows.
    index('recently_viewed_viewed_at_idx').on(t.viewedAt),
  ],
);

export type RecentlyViewed = typeof recentlyViewed.$inferSelect;

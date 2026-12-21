import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { timestamptz } from './columns.js';
import { listings } from './listings.js';
import { users } from './users.js';

/**
 * Listings a user saved (favourites, Step 13). One row per user and listing.
 *
 * `price_at_save_paise` is the asking price when the item was saved: "price dropped" compares the
 * current price with it. The price-drop alert job (worker) remembers the price it last alerted
 * about (`last_alert_price_paise`, `last_price_alert_at`), so a user is alerted only when the price
 * falls below what they were last told, and at most once per configured interval.
 */
export const favorites = pgTable(
  'favorites',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Asking price (paise) when the listing was saved. */
    priceAtSavePaise: bigint('price_at_save_paise', { mode: 'number' }).notNull(),
    /** The new price of the last price-drop alert sent for this favourite. */
    lastAlertPricePaise: bigint('last_alert_price_paise', { mode: 'number' }),
    lastPriceAlertAt: timestamptz('last_price_alert_at'),
  },
  (t) => [
    primaryKey({ name: 'favorites_pkey', columns: [t.userId, t.listingId] }),
    // Price-drop fan-out: everyone who saved a listing.
    index('favorites_listing_id_idx').on(t.listingId),
    // The favourites screen: newest first, keyset paging on (created_at, listing_id).
    index('favorites_user_created_at_idx').on(t.userId, t.createdAt.desc(), t.listingId.desc()),
    check('favorites_price_at_save_check', sql`${t.priceAtSavePaise} BETWEEN 100 AND 10000000000`),
    check(
      'favorites_last_alert_check',
      sql`(${t.lastAlertPricePaise} IS NULL) = (${t.lastPriceAlertAt} IS NULL)
        AND (${t.lastAlertPricePaise} IS NULL OR ${t.lastAlertPricePaise} BETWEEN 100 AND 10000000000)`,
    ),
  ],
);

export type Favorite = typeof favorites.$inferSelect;
export type NewFavorite = typeof favorites.$inferInsert;

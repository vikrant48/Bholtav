import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { listings } from './listings.js';
import { users } from './users.js';

/**
 * Saved searches (Step 13): a user's search filters, kept so new matching listings can alert them.
 *
 * - `params`: the public search parameters exactly as `toListingSearchParams` (@bholtav/validation)
 *   writes them, without `cursor` and `limit`. Clients open the search with them.
 * - `params_hash`: SHA-256 (hex) of the stable JSON of `params`: the same search is saved once.
 * - `search_params`: the resolved filters the match query is built from (categories and category
 *   fields resolved by the API; `ListingMatchParams` of @bholtav/search). The worker indexes them as
 *   a percolator query (OpenSearch), so each new listing finds its saved searches.
 * - `last_alerted_at`: the last "new matches" alert (at most one per configured window).
 * - `last_seen_at`: when the user last opened it ("N new" counts matches after this).
 *
 * Every change writes a `saved_search.*` outbox event (saved-search-events.ts).
 */
export const savedSearches = pgTable(
  'saved_searches',
  {
    id: uuidV7PrimaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    params: jsonb('params').$type<Record<string, string>>().notNull(),
    paramsHash: text('params_hash').notNull(),
    searchParams: jsonb('search_params').$type<Record<string, unknown>>().notNull(),
    alertsEnabled: boolean('alerts_enabled').notNull().default(true),
    lastAlertedAt: timestamptz('last_alerted_at'),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    ...auditTimestamps(),
  },
  (t) => [
    unique('saved_searches_user_params_key').on(t.userId, t.paramsHash),
    index('saved_searches_user_created_at_idx').on(t.userId, t.createdAt),
    check(
      'saved_searches_name_check',
      sql`char_length(${t.name}) BETWEEN 1 AND 60 AND ${t.name} = btrim(${t.name})`,
    ),
    check('saved_searches_params_check', sql`jsonb_typeof(${t.params}) = 'object'`),
    check('saved_searches_params_hash_check', sql`${t.paramsHash} ~ '^[0-9a-f]{64}$'`),
    check('saved_searches_search_params_check', sql`jsonb_typeof(${t.searchParams}) = 'object'`),
  ],
);

export type SavedSearch = typeof savedSearches.$inferSelect;
export type NewSavedSearch = typeof savedSearches.$inferInsert;

/**
 * Listings that matched a saved search (written by the worker when a listing is published). A
 * listing matches a search once, even if it is published again. `notified_at` is set when the
 * match was included in an alert (or can never be: e.g. the listing is no longer active).
 */
export const savedSearchMatches = pgTable(
  'saved_search_matches',
  {
    savedSearchId: uuid('saved_search_id')
      .notNull()
      .references(() => savedSearches.id, { onDelete: 'cascade' }),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id, { onDelete: 'cascade' }),
    matchedAt: timestamptz('matched_at').notNull().defaultNow(),
    notifiedAt: timestamptz('notified_at'),
  },
  (t) => [
    primaryKey({ name: 'saved_search_matches_pkey', columns: [t.savedSearchId, t.listingId] }),
    // The alert job: matches not yet alerted about.
    index('saved_search_matches_pending_idx')
      .on(t.savedSearchId)
      .where(sql`${t.notifiedAt} IS NULL`),
    // Deleting a listing (a draft) checks this table.
    index('saved_search_matches_listing_id_idx').on(t.listingId),
    // Daily clean-up of old, already alerted matches.
    index('saved_search_matches_notified_at_idx')
      .on(t.notifiedAt)
      .where(sql`${t.notifiedAt} IS NOT NULL`),
  ],
);

export type SavedSearchMatch = typeof savedSearchMatches.$inferSelect;

import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';
import { categories } from './categories.js';
import { auditTimestamps, geographyPoint, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { itemConditionEnum, listingStatusEnum } from './enums.js';
import { users } from './users.js';

/** A stored category detail value (checked against the category's attribute schema). */
export type StoredListingDetails = Record<string, string | number | boolean | string[]>;

/**
 * Size of the grid (degrees) the public location is snapped to: 0.01° is about 1.1 km north–south
 * and about 1 km east–west in India, so the exact point is at most ~0.7 km from the public one.
 */
export const APPROX_LOCATION_GRID_DEGREES = 0.01;

/**
 * Items for sale (brief §2 sell flow).
 *
 * Privacy (brief §5): `location` is the exact point and `minPricePaise` the hidden minimum price;
 * both are only ever returned to the seller. Buyers get `approxLocation`, which the database
 * derives from `location` (snapped to a ~1 km grid, so editing the pin inside one cell reveals
 * nothing new).
 *
 * Status changes are checked by a trigger (migration 0009): only the transitions of the listing
 * lifecycle are possible, whatever the code does. A draft may be incomplete; any listing buyers can
 * see (or that is waiting for review) has every required field (CHECK constraint).
 */
export const listings = pgTable(
  'listings',
  {
    id: uuidV7PrimaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: listingStatusEnum('status').notNull().default('draft'),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    title: text('title'),
    description: text('description'),
    condition: itemConditionEnum('condition'),
    purchaseYear: smallint('purchase_year'),
    reasonForSelling: text('reason_for_selling'),
    details: jsonb('details').$type<StoredListingDetails>().notNull().default({}),
    /** Asking price in paise (BIGINT: prices go up to Rs 10 crore). */
    pricePaise: bigint('price_paise', { mode: 'number' }),
    openToOffers: boolean('open_to_offers').notNull().default(true),
    /** Hidden minimum price in paise (private). */
    minPricePaise: bigint('min_price_paise', { mode: 'number' }),
    /** Exact location (private). */
    location: geographyPoint('location'),
    /** Public location: `location` snapped to the APPROX_LOCATION_GRID_DEGREES grid. */
    approxLocation: geographyPoint('approx_location').generatedAlwaysAs(
      sql`(ST_SnapToGrid(("location")::geometry, 0.01))::geography(Point,4326)`,
    ),
    locality: text('locality'),
    /** Views by other people (deduplicated per viewer; flushed from Redis by the worker). */
    viewCount: bigint('view_count', { mode: 'number' }).notNull().default(0),
    /**
     * The reason the seller sees: required while `rejected` (a `listing.rejected.*` code of the
     * basic checks, or a `moderation.*` code); optional while `removed` (a `moderation.*` code) or
     * while moderation holds it in `pending_review` (e.g. `moderation.reported`); null otherwise.
     */
    rejectionReason: text('rejection_reason'),
    /** Last time the seller sent it to review. */
    submittedAt: timestamptz('submitted_at'),
    /** First time it went live. */
    publishedAt: timestamptz('published_at'),
    /** When an active listing expires (renewing moves it). */
    expiresAt: timestamptz('expires_at'),
    soldAt: timestamptz('sold_at'),
    archivedAt: timestamptz('archived_at'),
    ...auditTimestamps(),
  },
  (t) => [
    // "My listings": newest first (IDs are time-ordered UUID v7), deleted listings left out.
    index('listings_seller_id_idx')
      .on(t.sellerId, t.id.desc())
      .where(sql`${t.status} <> 'archived'`),
    // Expiry sweep (worker).
    index('listings_active_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'active'`),
    // Moderation queue.
    index('listings_pending_submitted_at_idx')
      .on(t.submittedAt)
      .where(sql`${t.status} = 'pending_review'`),
    // Admin dashboard (Step 20): listings published per day.
    index('listings_published_at_idx')
      .on(t.publishedAt)
      .where(sql`${t.publishedAt} IS NOT NULL`),
    check(
      'listings_complete_check',
      sql`${t.status} IN ('draft', 'rejected', 'archived', 'removed') OR (
        ${t.categoryId} IS NOT NULL AND ${t.title} IS NOT NULL AND ${t.description} IS NOT NULL
        AND ${t.condition} IS NOT NULL AND ${t.pricePaise} IS NOT NULL AND ${t.location} IS NOT NULL)`,
    ),
    check(
      'listings_title_check',
      sql`${t.title} IS NULL OR (char_length(${t.title}) BETWEEN 1 AND 80 AND ${t.title} = btrim(${t.title}))`,
    ),
    check('listings_description_check', sql`char_length(${t.description}) BETWEEN 1 AND 4000`),
    check(
      'listings_reason_for_selling_check',
      sql`char_length(${t.reasonForSelling}) BETWEEN 1 AND 300`,
    ),
    check('listings_locality_check', sql`char_length(${t.locality}) BETWEEN 1 AND 120`),
    check('listings_purchase_year_check', sql`${t.purchaseYear} BETWEEN 1950 AND 2100`),
    check('listings_details_check', sql`jsonb_typeof(${t.details}) = 'object'`),
    check(
      'listings_price_check',
      sql`${t.pricePaise} BETWEEN 100 AND 10000000000 AND ${t.pricePaise} % 100 = 0`,
    ),
    check(
      'listings_min_price_check',
      sql`${t.minPricePaise} BETWEEN 100 AND 10000000000 AND ${t.minPricePaise} % 100 = 0
        AND (${t.pricePaise} IS NULL OR ${t.minPricePaise} <= ${t.pricePaise})`,
    ),
    check('listings_view_count_check', sql`${t.viewCount} >= 0`),
    check(
      'listings_rejection_reason_check',
      sql`(${t.status} <> 'rejected' OR ${t.rejectionReason} IS NOT NULL)
        AND (${t.status} IN ('rejected', 'removed', 'pending_review') OR ${t.rejectionReason} IS NULL)
        AND (${t.rejectionReason} IS NULL
          OR ${t.rejectionReason} ~ '^(listing\\.rejected|moderation)\\.[a-z_]{1,60}$')`,
    ),
    check(
      'listings_status_dates_check',
      sql`(${t.status} <> 'pending_review' OR ${t.submittedAt} IS NOT NULL)
        AND (${t.status} NOT IN ('active', 'reserved', 'expired', 'sold') OR ${t.publishedAt} IS NOT NULL)
        AND (${t.status} NOT IN ('active', 'reserved', 'expired') OR ${t.expiresAt} IS NOT NULL)
        AND (${t.status} <> 'sold' OR ${t.soldAt} IS NOT NULL)
        AND (${t.status} <> 'archived' OR ${t.archivedAt} IS NOT NULL)`,
    ),
  ],
);

export type Listing = typeof listings.$inferSelect;
export type NewListing = typeof listings.$inferInsert;

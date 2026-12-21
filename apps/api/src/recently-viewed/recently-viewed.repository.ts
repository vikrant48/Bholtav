import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  type Database,
  desc,
  eq,
  inArray,
  listings,
  recentlyViewed,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import {
  PUBLIC_LISTING_STATUSES,
  RECENTLY_VIEWED_LIMIT,
  RECENTLY_VIEWED_RETENTION_DAYS,
} from '@bholtav/validation';
import { DATABASE } from '../database/database.module.js';
import { savedListingColumns, type SavedListingRecord } from '../listings/saved-listing.view.js';

/** One row of the recently viewed list. */
export interface RecentlyViewedRecord {
  readonly listing: SavedListingRecord;
  readonly viewedAt: Date;
}

/** Recently viewed listings (Step 13), stored on the account. Every query is scoped to one user. */
@Injectable()
export class RecentlyViewedRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  get replica(): Database['replica'] {
    return this.database.replica;
  }

  async findListing(
    listingId: string,
  ): Promise<Pick<SavedListingRecord, 'sellerId' | 'status' | 'sellerStatus'> | undefined> {
    const [row] = await this.database.primary
      .select({
        sellerId: listings.sellerId,
        status: listings.status,
        sellerStatus: users.status,
      })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(eq(listings.id, listingId));
    return row;
  }

  /**
   * Records a view (moves the listing to the top) and drops the user's views beyond the newest
   * RECENTLY_VIEWED_LIMIT. The list is that short, so the OFFSET reads at most a few dozen rows.
   */
  async record(tx: Tx, userId: string, listingId: string): Promise<void> {
    await tx
      .insert(recentlyViewed)
      .values({ userId, listingId })
      .onConflictDoUpdate({
        target: [recentlyViewed.userId, recentlyViewed.listingId],
        set: { viewedAt: sql`now()` },
      });
    const older = tx
      .select({ listingId: recentlyViewed.listingId })
      .from(recentlyViewed)
      .where(eq(recentlyViewed.userId, userId))
      .orderBy(desc(recentlyViewed.viewedAt), desc(recentlyViewed.listingId))
      .offset(RECENTLY_VIEWED_LIMIT);
    await tx
      .delete(recentlyViewed)
      .where(and(eq(recentlyViewed.userId, userId), inArray(recentlyViewed.listingId, older)));
  }

  /**
   * The user's views of listings buyers can still open, newest first, within the retention window
   * (older rows may wait for the worker's daily clean-up).
   */
  async list(userId: string): Promise<RecentlyViewedRecord[]> {
    return this.database.replica
      .select({ listing: savedListingColumns, viewedAt: recentlyViewed.viewedAt })
      .from(recentlyViewed)
      .innerJoin(listings, eq(listings.id, recentlyViewed.listingId))
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(
        and(
          eq(recentlyViewed.userId, userId),
          sql`${recentlyViewed.viewedAt} >= now() - make_interval(days => ${RECENTLY_VIEWED_RETENTION_DAYS})`,
          inArray(listings.status, [...PUBLIC_LISTING_STATUSES]),
          eq(users.status, 'active'),
        ),
      )
      .orderBy(desc(recentlyViewed.viewedAt), desc(recentlyViewed.listingId))
      .limit(RECENTLY_VIEWED_LIMIT);
  }

  async clear(userId: string): Promise<void> {
    await this.database.primary.delete(recentlyViewed).where(eq(recentlyViewed.userId, userId));
  }

  /** Account deletion. TODO(DPDP export): include the user's views in the data export. */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await tx.delete(recentlyViewed).where(eq(recentlyViewed.userId, userId));
  }
}

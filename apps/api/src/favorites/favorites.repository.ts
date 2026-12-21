import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  count,
  type Database,
  desc,
  eq,
  favorites,
  inArray,
  type Listing,
  listings,
  type Tx,
  type User,
  users,
} from '@bholtav/db';
import { DATABASE } from '../database/database.module.js';
import { afterKeyset, exactTimestamp, type TimeKeyset } from '../common/keyset.js';
import { savedListingColumns, type SavedListingRecord } from '../listings/saved-listing.view.js';

/** What saving a listing needs to know about it. */
export interface SavableListing {
  readonly sellerId: string;
  readonly status: Listing['status'];
  readonly pricePaise: number | null;
  readonly sellerStatus: User['status'];
}

/** One row of the favourites list. */
export interface FavoriteRecord {
  readonly listing: SavedListingRecord;
  readonly createdAt: Date;
  /** `created_at` with microseconds, for the cursor. */
  readonly createdAtExact: string;
  readonly priceAtSavePaise: number;
}

/** Favourites (Step 13). Every query is scoped to one user. */
@Injectable()
export class FavoritesRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  get replica(): Database['replica'] {
    return this.database.replica;
  }

  async findListing(tx: Tx, listingId: string): Promise<SavableListing | undefined> {
    const [row] = await tx
      .select({
        sellerId: listings.sellerId,
        status: listings.status,
        pricePaise: listings.pricePaise,
        sellerStatus: users.status,
      })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(eq(listings.id, listingId));
    return row;
  }

  async exists(tx: Tx, userId: string, listingId: string): Promise<boolean> {
    const [row] = await tx
      .select({ listingId: favorites.listingId })
      .from(favorites)
      .where(and(eq(favorites.userId, userId), eq(favorites.listingId, listingId)));
    return row !== undefined;
  }

  async count(tx: Tx, userId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(favorites)
      .where(eq(favorites.userId, userId));
    return row?.value ?? 0;
  }

  async insert(
    tx: Tx,
    values: { userId: string; listingId: string; priceAtSavePaise: number },
  ): Promise<void> {
    await tx.insert(favorites).values(values).onConflictDoNothing();
  }

  async delete(userId: string, listingId: string): Promise<void> {
    await this.database.primary
      .delete(favorites)
      .where(and(eq(favorites.userId, userId), eq(favorites.listingId, listingId)));
  }

  /**
   * The user's favourites, newest first, after the keyset position. Read from the replica (a heavy
   * list; the clients update their own view right away when saving or removing).
   */
  async page(userId: string, after: TimeKeyset | null, limit: number): Promise<FavoriteRecord[]> {
    const conditions = [
      eq(favorites.userId, userId),
      after === null ? undefined : afterKeyset(favorites.createdAt, favorites.listingId, after),
    ].filter((condition) => condition !== undefined);
    return this.database.replica
      .select({
        listing: savedListingColumns,
        createdAt: favorites.createdAt,
        createdAtExact: exactTimestamp(favorites.createdAt),
        priceAtSavePaise: favorites.priceAtSavePaise,
      })
      .from(favorites)
      .innerJoin(listings, eq(listings.id, favorites.listingId))
      .innerJoin(users, eq(users.id, listings.sellerId))
      .where(and(...conditions))
      .orderBy(desc(favorites.createdAt), desc(favorites.listingId))
      .limit(limit);
  }

  /** Which of these listings the user saved. */
  async savedIds(userId: string, listingIds: readonly string[]): Promise<string[]> {
    const rows = await this.database.primary
      .select({ listingId: favorites.listingId })
      .from(favorites)
      .where(and(eq(favorites.userId, userId), inArray(favorites.listingId, [...listingIds])));
    return rows.map((row) => row.listingId);
  }

  /** Account deletion. TODO(DPDP export): include the user's favourites in the data export. */
  async deleteAllOf(tx: Tx, userId: string): Promise<void> {
    await tx.delete(favorites).where(eq(favorites.userId, userId));
  }
}

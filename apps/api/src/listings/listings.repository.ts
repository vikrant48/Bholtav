import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  type Database,
  desc,
  eq,
  inArray,
  type Listing,
  listingMedia,
  listings,
  media,
  type Media as MediaRow,
  type NewListing,
  type OrderRow,
  orders,
  profiles,
  sellerPayoutAccounts,
  sql,
  type Tx,
  users,
  userTrust,
  type UserTrustRow,
} from '@bholtav/db';
import type { AccountStatus } from '@bholtav/shared-types';
import { DATABASE } from '../database/database.module.js';
import { coverPhotosOf } from './saved-listing.view.js';

type Executor = Database['primary'] | Tx;

/** Columns the seller can write (status and dates change only through the lifecycle methods). */
export type ListingContent = Pick<
  NewListing,
  | 'categoryId'
  | 'title'
  | 'description'
  | 'condition'
  | 'purchaseYear'
  | 'reasonForSelling'
  | 'details'
  | 'pricePaise'
  | 'openToOffers'
  | 'minPricePaise'
  | 'location'
  | 'locality'
>;

/** Lifecycle columns, set by the service when the status changes. */
export type ListingLifecycle = Partial<
  Pick<
    NewListing,
    | 'status'
    | 'rejectionReason'
    | 'submittedAt'
    | 'publishedAt'
    | 'expiresAt'
    | 'soldAt'
    | 'archivedAt'
  >
>;

/** A media item and the listing it is linked to (if any). */
export interface AttachableMedia {
  readonly media: MediaRow;
  readonly linkedListingId: string | null;
}

/** Everything the public detail view needs, read in one go. */
export interface PublicListingRecord {
  readonly listing: Listing;
  readonly sellerStatus: string;
  readonly sellerSince: Date;
  /** "Verified seller": a verified phone number (Step 11/12, same rule as search). */
  readonly sellerVerified: boolean;
  readonly sellerName: string | null;
  readonly sellerAvatar: MediaRow | null;
  /** The seller's Trust Score (Step 18; null until the worker has scored them). */
  readonly sellerTrust: UserTrustRow | null;
  /** Secure Pay KYC done (payout account `activated`): the `id_verified` badge. */
  readonly sellerIdVerified: boolean;
  readonly media: readonly MediaRow[];
}

/** One "My listings" row: the listing and the thumbnail key of its first processed photo. */
export interface ListingSummaryRecord {
  readonly listing: Listing;
  readonly cover: MediaRow | null;
}

@Injectable()
export class ListingsRepository {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  get primary(): Database['primary'] {
    return this.database.primary;
  }

  async insertDraft(tx: Tx, sellerId: string, content: Partial<ListingContent>): Promise<Listing> {
    const [row] = await tx
      .insert(listings)
      .values({ ...content, sellerId })
      .returning();
    if (row === undefined) throw new Error('listing insert returned no row');
    return row;
  }

  /**
   * Locks the seller's account row for this transaction and returns its status. Serialises the
   * seller's new drafts (the draft cap) and orders them against account deletion, which locks the
   * same row: a draft is either created first (and erased by the deletion) or refused.
   */
  async lockSeller(tx: Tx, sellerId: string): Promise<AccountStatus | undefined> {
    const [row] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, sellerId))
      .for('no key update');
    return row?.status;
  }

  async countDrafts(tx: Tx, sellerId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(listings)
      .where(and(eq(listings.sellerId, sellerId), eq(listings.status, 'draft')));
    return row?.value ?? 0;
  }

  /** The seller's listing, locked for a change. Other sellers' listings are never returned. */
  async lockOwned(tx: Tx, sellerId: string, id: string): Promise<Listing | undefined> {
    const [row] = await tx
      .select()
      .from(listings)
      .where(and(eq(listings.id, id), eq(listings.sellerId, sellerId)))
      .for('update');
    return row;
  }

  async findOwned(
    sellerId: string,
    id: string,
    executor: Executor = this.database.primary,
  ): Promise<Listing | undefined> {
    const [row] = await executor
      .select()
      .from(listings)
      .where(and(eq(listings.id, id), eq(listings.sellerId, sellerId)));
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    values: Partial<ListingContent> & ListingLifecycle,
  ): Promise<Listing> {
    // updated_at is always set (the trigger does too), so an update that only changes the media
    // still has a column to write.
    const [row] = await tx
      .update(listings)
      .set({ ...values, updatedAt: sql`now()` })
      .where(eq(listings.id, id))
      .returning();
    if (row === undefined) throw new Error(`listing ${id} vanished`);
    return row;
  }

  /** Status of the listing's newest order (Step 17: relisting needs a refunded one). */
  async latestOrderStatus(tx: Tx, listingId: string): Promise<OrderRow['status'] | undefined> {
    const [row] = await tx
      .select({ status: orders.status })
      .from(orders)
      .where(eq(orders.listingId, listingId))
      .orderBy(desc(orders.createdAt), desc(orders.id))
      .limit(1);
    return row?.status;
  }

  /** Whether the seller has set up a profile (buyers see the seller's name). */
  async sellerHasProfile(tx: Tx, sellerId: string): Promise<boolean> {
    const [row] = await tx
      .select({ userId: profiles.userId })
      .from(profiles)
      .where(eq(profiles.userId, sellerId));
    return row !== undefined;
  }

  async deleteDraft(tx: Tx, id: string): Promise<void> {
    await tx.delete(listings).where(and(eq(listings.id, id), eq(listings.status, 'draft')));
  }

  /** The listing's photos and video, in display order. */
  async mediaOf(
    listingId: string,
    executor: Executor = this.database.primary,
  ): Promise<MediaRow[]> {
    const rows = await executor
      .select({ media })
      .from(listingMedia)
      .innerJoin(media, eq(media.id, listingMedia.mediaId))
      .where(eq(listingMedia.listingId, listingId))
      .orderBy(asc(listingMedia.position));
    return rows.map((row) => row.media);
  }

  /**
   * The seller's media items with these IDs, locked, with the listing each is linked to. Media of
   * other users is not returned (the caller treats it as unavailable).
   */
  async lockSellerMedia(
    tx: Tx,
    sellerId: string,
    ids: readonly string[],
  ): Promise<AttachableMedia[]> {
    if (ids.length === 0) return [];
    const locked = await tx
      .select()
      .from(media)
      .where(and(inArray(media.id, [...ids]), eq(media.ownerId, sellerId)))
      .for('update');
    if (locked.length === 0) return [];
    // A separate statement, after the locks: it sees links committed by a transaction that held
    // a lock we waited for (the same statement would still see its own older snapshot).
    const links = await tx
      .select({ mediaId: listingMedia.mediaId, listingId: listingMedia.listingId })
      .from(listingMedia)
      .where(
        inArray(
          listingMedia.mediaId,
          locked.map((row) => row.id),
        ),
      );
    const linkedTo = new Map(links.map((link) => [link.mediaId, link.listingId]));
    return locked.map((row) => ({ media: row, linkedListingId: linkedTo.get(row.id) ?? null }));
  }

  /** Replaces the listing's media with these IDs in this order (photos first, then the video). */
  async replaceMedia(tx: Tx, listingId: string, orderedIds: readonly string[]): Promise<void> {
    await tx.delete(listingMedia).where(eq(listingMedia.listingId, listingId));
    if (orderedIds.length === 0) return;
    await tx
      .insert(listingMedia)
      .values(orderedIds.map((mediaId, position) => ({ listingId, mediaId, position })));
  }

  /**
   * A listing with its seller and media, for the public detail view. Read from the primary: the
   * result is cached, and a lagging replica could put a listing that was just deleted, sold or
   * changed back into the cache for its whole lifetime.
   */
  async findPublic(id: string): Promise<PublicListingRecord | undefined> {
    const reader = this.database.primary;
    const [row] = await reader
      .select({
        listing: listings,
        sellerStatus: users.status,
        sellerSince: users.createdAt,
        sellerVerified: sql<boolean>`${users.phoneVerifiedAt} IS NOT NULL`,
        sellerName: profiles.displayName,
        sellerAvatar: media,
        sellerTrust: userTrust,
        sellerIdVerified: sql<boolean>`COALESCE(${sellerPayoutAccounts.status} = 'activated', false)`,
      })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .leftJoin(profiles, eq(profiles.userId, listings.sellerId))
      .leftJoin(media, eq(media.id, profiles.avatarMediaId))
      .leftJoin(userTrust, eq(userTrust.userId, listings.sellerId))
      .leftJoin(sellerPayoutAccounts, eq(sellerPayoutAccounts.userId, listings.sellerId))
      .where(eq(listings.id, id));
    if (row === undefined) return undefined;
    return { ...row, media: await this.mediaOf(id, reader) };
  }

  /**
   * The seller's listings, newest first (deleted ones left out), after the listing `afterId`.
   * IDs are UUID v7 (time-ordered), so they are the sort key.
   */
  async listMine(
    sellerId: string,
    options: { status?: Listing['status'] | undefined; afterId: string | null; limit: number },
  ): Promise<ListingSummaryRecord[]> {
    const conditions = [
      eq(listings.sellerId, sellerId),
      sql`${listings.status} <> 'archived'`,
      options.status === undefined ? undefined : eq(listings.status, options.status),
      options.afterId === null ? undefined : sql`${listings.id} < ${options.afterId}::uuid`,
    ].filter((condition) => condition !== undefined);
    const page = await this.database.primary
      .select()
      .from(listings)
      .where(and(...conditions))
      .orderBy(desc(listings.id))
      .limit(options.limit);
    if (page.length === 0) return [];

    // The cover of each listing on the page: its first ready photo (lowest position).
    const coverOf = await coverPhotosOf(
      this.database.primary,
      page.map((listing) => listing.id),
    );
    const rows = page.map((listing) => ({ listing, cover: coverOf.get(listing.id) ?? null }));
    return rows;
  }

  /** IDs of the seller's listings buyers can see (their cached pages show the seller's profile). */
  async publicIdsOf(sellerId: string): Promise<string[]> {
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(
        and(
          eq(listings.sellerId, sellerId),
          inArray(listings.status, ['active', 'reserved', 'sold']),
        ),
      );
    return rows.map((row) => row.id);
  }

  // ---- Account deletion ------------------------------------------------------------------------

  /** The seller's drafts, locked (account deletion erases them). */
  async lockDraftsOf(tx: Tx, sellerId: string): Promise<Listing[]> {
    return tx
      .select()
      .from(listings)
      .where(and(eq(listings.sellerId, sellerId), eq(listings.status, 'draft')))
      .for('update');
  }

  /** The seller's published listings that are not deleted or taken down yet, locked. */
  async lockOpenPublishedOf(tx: Tx, sellerId: string): Promise<Listing[]> {
    return tx
      .select()
      .from(listings)
      .where(
        and(
          eq(listings.sellerId, sellerId),
          inArray(listings.status, [
            'pending_review',
            'rejected',
            'active',
            'reserved',
            'expired',
            'sold',
          ]),
        ),
      )
      .for('update');
  }
}

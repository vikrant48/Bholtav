import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  categories,
  type Database,
  eq,
  gt,
  gte,
  inArray,
  listingMedia,
  listings,
  media,
  or,
  publicMediaUrl,
  sql,
  users,
  userTrust,
} from '@bholtav/db';
import type { ListingIndexSource } from '@bholtav/search';
import { mergeAttributeSchemas } from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';

/**
 * Reads listings for the search index. Always from the primary: an outbox event is handled right
 * after its transaction commits, and a replica may not have it yet.
 *
 * Columns are listed one by one: the exact location and the hidden minimum price are never read
 * here, so they can never reach the index (brief §5).
 */
@Injectable()
export class SearchRepository {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** The database clock (reindex catch-up is measured against it, not the worker's clock). */
  async now(): Promise<Date> {
    const result = await this.database.primary.execute<{ ms: number }>(
      sql`SELECT (extract(epoch FROM now()) * 1000)::float8 AS ms`,
    );
    const ms = result.rows[0]?.ms;
    if (ms === undefined) throw new Error('SELECT now() returned no row');
    return new Date(Math.floor(ms));
  }

  /** Up to `limit` active listing IDs after `afterId`, in ID order (keyset pagination). */
  async activeIdsAfter(afterId: string | null, limit: number): Promise<string[]> {
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(
        afterId === null
          ? eq(listings.status, 'active')
          : and(eq(listings.status, 'active'), gt(listings.id, afterId)),
      )
      .orderBy(asc(listings.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /**
   * Up to `limit` active listing IDs of one seller after `afterId`, in ID order (keyset). Used to
   * re-index a seller's listings when their Trust Score changed (Step 18).
   */
  async activeIdsOfSellerAfter(
    sellerId: string,
    afterId: string | null,
    limit: number,
  ): Promise<string[]> {
    const ofSeller = and(eq(listings.sellerId, sellerId), eq(listings.status, 'active'));
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(afterId === null ? ofSeller : and(ofSeller, gt(listings.id, afterId)))
      .orderBy(asc(listings.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /**
   * Up to `limit` IDs of listings (any status) changed at or after `since`, in ID order after
   * `afterId`. Used to catch up with changes made while a reindex was running.
   */
  async changedSinceAfter(since: Date, afterId: string | null, limit: number): Promise<string[]> {
    const changed = gte(listings.updatedAt, since);
    const rows = await this.database.primary
      .select({ id: listings.id })
      .from(listings)
      .where(afterId === null ? changed : and(changed, gt(listings.id, afterId)))
      .orderBy(asc(listings.id))
      .limit(limit);
    return rows.map((row) => row.id);
  }

  /** What the index needs for each listing that still exists (missing IDs are left out). */
  async loadSources(ids: readonly string[]): Promise<Map<string, ListingIndexSource>> {
    const result = new Map<string, ListingIndexSource>();
    if (ids.length === 0) return result;
    const db = this.database.primary;

    const rows = await db
      .select({
        id: listings.id,
        sellerId: listings.sellerId,
        status: listings.status,
        sellerStatus: users.status,
        sellerMemberSince: users.createdAt,
        sellerVerified: sql<boolean>`${users.phoneVerifiedAt} IS NOT NULL`,
        // Step 18: null until the worker computed the seller's score (also used while "New").
        sellerTrustScore: userTrust.score,
        categoryId: listings.categoryId,
        categoryParentId: categories.parentId,
        categoryAttributes: categories.attributeSchema,
        title: listings.title,
        description: listings.description,
        condition: listings.condition,
        purchaseYear: listings.purchaseYear,
        details: listings.details,
        pricePaise: listings.pricePaise,
        openToOffers: listings.openToOffers,
        approxLocation: listings.approxLocation,
        locality: listings.locality,
        createdAt: listings.createdAt,
        publishedAt: listings.publishedAt,
        expiresAt: listings.expiresAt,
        updatedAt: listings.updatedAt,
      })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.sellerId))
      .leftJoin(userTrust, eq(userTrust.userId, listings.sellerId))
      .leftJoin(categories, eq(categories.id, listings.categoryId))
      .where(inArray(listings.id, [...ids]));
    if (rows.length === 0) return result;

    const parentIds = [
      ...new Set(
        rows.flatMap((row) => (row.categoryParentId === null ? [] : [row.categoryParentId])),
      ),
    ];
    const parents = new Map(
      parentIds.length === 0
        ? []
        : (
            await db
              .select({ id: categories.id, attributeSchema: categories.attributeSchema })
              .from(categories)
              .where(inArray(categories.id, parentIds))
          ).map((row) => [row.id, row.attributeSchema] as const),
    );

    const mediaRows = await db
      .select({
        listingId: listingMedia.listingId,
        purpose: media.purpose,
        variants: media.variants,
      })
      .from(listingMedia)
      .innerJoin(media, eq(media.id, listingMedia.mediaId))
      .where(
        and(
          inArray(
            listingMedia.listingId,
            rows.map((row) => row.id),
          ),
          eq(media.status, 'ready'),
          or(eq(media.purpose, 'listing_photo'), eq(media.purpose, 'listing_video')),
        ),
      )
      .orderBy(asc(listingMedia.listingId), asc(listingMedia.position));

    const mediaByListing = new Map<string, typeof mediaRows>();
    for (const row of mediaRows) {
      const list = mediaByListing.get(row.listingId) ?? [];
      list.push(row);
      mediaByListing.set(row.listingId, list);
    }

    for (const row of rows) {
      const attached = mediaByListing.get(row.id) ?? [];
      const photos = attached.filter((item) => item.purpose === 'listing_photo');
      const cover = photos.find((item) => item.variants !== null)?.variants?.medium;
      const parentAttributes =
        row.categoryParentId === null ? [] : (parents.get(row.categoryParentId) ?? []);
      result.set(row.id, {
        id: row.id,
        sellerId: row.sellerId,
        status: row.status,
        sellerStatus: row.sellerStatus,
        sellerMemberSince: row.sellerMemberSince,
        sellerVerified: row.sellerVerified,
        sellerTrustScore: row.sellerTrustScore,
        categoryId: row.categoryId,
        categoryParentId: row.categoryParentId,
        categoryFields: mergeAttributeSchemas(parentAttributes, row.categoryAttributes ?? []),
        title: row.title,
        description: row.description,
        condition: row.condition,
        purchaseYear: row.purchaseYear,
        details: row.details,
        pricePaise: row.pricePaise,
        openToOffers: row.openToOffers,
        approxLocation: row.approxLocation,
        locality: row.locality,
        coverPhoto:
          cover === undefined
            ? null
            : {
                url: publicMediaUrl(this.env.MEDIA_PUBLIC_BASE_URL, cover.key),
                width: cover.width,
                height: cover.height,
              },
        photoCount: photos.length,
        hasVideo: attached.some((item) => item.purpose === 'listing_video'),
        createdAt: row.createdAt,
        publishedAt: row.publishedAt,
        expiresAt: row.expiresAt,
        updatedAt: row.updatedAt,
      });
    }
    return result;
  }
}

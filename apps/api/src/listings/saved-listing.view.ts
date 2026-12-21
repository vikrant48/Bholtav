import {
  and,
  asc,
  type Db,
  eq,
  inArray,
  type Listing,
  listingMedia,
  listings,
  media,
  type Media as MediaRow,
  publicMediaUrl,
  type User,
  users,
} from '@bholtav/db';
import { PUBLIC_LISTING_STATUSES, type SavedListing } from '@bholtav/validation';

/*
 * The short listing view of the favourites and recently viewed lists (Step 13), read straight from
 * PostgreSQL. Built field by field from public columns only: never the exact location, the hidden
 * minimum price or anything about the seller beyond whether their account is active.
 */

/** Columns to select (with `listings` joined to its seller in `users`). */
export const savedListingColumns = {
  id: listings.id,
  sellerId: listings.sellerId,
  status: listings.status,
  title: listings.title,
  pricePaise: listings.pricePaise,
  openToOffers: listings.openToOffers,
  condition: listings.condition,
  locality: listings.locality,
  publishedAt: listings.publishedAt,
  sellerStatus: users.status,
};

export interface SavedListingRecord {
  readonly id: string;
  readonly sellerId: string;
  readonly status: Listing['status'];
  readonly title: string | null;
  readonly pricePaise: number | null;
  readonly openToOffers: boolean;
  readonly condition: Listing['condition'];
  readonly locality: string | null;
  readonly publishedAt: Date | null;
  readonly sellerStatus: User['status'];
}

/** Whether buyers can open the listing: a public status and an active seller (as the listing page). */
export function isPublicListing(record: {
  readonly status: Listing['status'];
  readonly sellerStatus: User['status'];
}): boolean {
  return (
    (PUBLIC_LISTING_STATUSES as readonly string[]).includes(record.status) &&
    record.sellerStatus === 'active'
  );
}

/**
 * The listing for a list row. Listings buyers can no longer open are `unavailable` with only their
 * ID and title.
 */
export function toSavedListing(
  record: SavedListingRecord,
  cover: MediaRow | undefined,
  publicBaseUrl: string,
): SavedListing {
  const { title, pricePaise, condition, publishedAt } = record;
  if (
    !isPublicListing(record) ||
    title === null ||
    pricePaise === null ||
    condition === null ||
    publishedAt === null
  ) {
    return {
      id: record.id,
      title: title ?? '',
      status: 'unavailable',
      pricePaise: null,
      openToOffers: null,
      condition: null,
      coverPhoto: null,
      locality: null,
      publishedAt: null,
    };
  }
  const medium = cover?.status === 'ready' ? cover.variants?.medium : undefined;
  return {
    id: record.id,
    title,
    status: record.status as Exclude<SavedListing['status'], 'unavailable'>,
    pricePaise,
    openToOffers: record.openToOffers,
    condition,
    coverPhoto:
      medium === undefined
        ? null
        : {
            url: publicMediaUrl(publicBaseUrl, medium.key),
            width: medium.width,
            height: medium.height,
          },
    locality: record.locality,
    publishedAt: publishedAt.toISOString(),
  };
}

/** The cover of each listing: its first processed (`ready`) photo. */
export async function coverPhotosOf(
  executor: Db,
  listingIds: readonly string[],
): Promise<Map<string, MediaRow>> {
  if (listingIds.length === 0) return new Map();
  const rows = await executor
    .selectDistinctOn([listingMedia.listingId], { listingId: listingMedia.listingId, media })
    .from(listingMedia)
    .innerJoin(media, eq(media.id, listingMedia.mediaId))
    .where(
      and(
        inArray(listingMedia.listingId, [...listingIds]),
        eq(media.purpose, 'listing_photo'),
        eq(media.status, 'ready'),
      ),
    )
    .orderBy(listingMedia.listingId, asc(listingMedia.position));
  return new Map(rows.map((row) => [row.listingId, row.media]));
}

import {
  type Listing,
  type Media as MediaRow,
  muxStreamUrl,
  muxThumbnailUrl,
  publicMediaUrl,
  type StoredImageVariant,
} from '@bholtav/db';
import {
  listingModerationView,
  type MyListing,
  type MyListingSummary,
  PUBLIC_LISTING_STATUSES,
  type PublicListing,
} from '@bholtav/validation';
import { toMedia } from '../media/media.view.js';
import { trustSummaryOf } from '../users/trust.view.js';
import type { ListingSummaryRecord, PublicListingRecord } from './listings.repository.js';

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

function splitMedia(rows: readonly MediaRow[]): { photos: MediaRow[]; video: MediaRow | null } {
  return {
    photos: rows.filter((row) => row.purpose === 'listing_photo'),
    video: rows.find((row) => row.purpose === 'listing_video') ?? null,
  };
}

/** The seller's own view: every field, including the exact location and hidden minimum price. */
export function toMyListing(
  listing: Listing,
  mediaRows: readonly MediaRow[],
  publicBaseUrl: string,
): MyListing {
  const { photos, video } = splitMedia(mediaRows);
  return {
    id: listing.id,
    status: listing.status,
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    purchaseYear: listing.purchaseYear,
    reasonForSelling: listing.reasonForSelling,
    details: listing.details,
    pricePaise: listing.pricePaise,
    openToOffers: listing.openToOffers,
    minPricePaise: listing.minPricePaise,
    location: listing.location,
    approxLocation: listing.approxLocation,
    locality: listing.locality,
    photos: photos.map((row) => toMedia(row, publicBaseUrl)),
    video: video === null ? null : toMedia(video, publicBaseUrl),
    viewCount: listing.viewCount,
    rejectionReason: listing.rejectionReason,
    moderation: listingModerationView(listing.status, listing.rejectionReason),
    submittedAt: iso(listing.submittedAt),
    publishedAt: iso(listing.publishedAt),
    expiresAt: iso(listing.expiresAt),
    soldAt: iso(listing.soldAt),
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
  };
}

export function toMyListingSummary(
  { listing, cover }: ListingSummaryRecord,
  publicBaseUrl: string,
): MyListingSummary {
  return {
    id: listing.id,
    status: listing.status,
    title: listing.title,
    pricePaise: listing.pricePaise,
    coverPhotoUrl:
      cover?.status === 'ready' && cover.variants !== null
        ? publicMediaUrl(publicBaseUrl, cover.variants.thumb.key)
        : null,
    viewCount: listing.viewCount,
    rejectionReason: listing.rejectionReason,
    moderation: listingModerationView(listing.status, listing.rejectionReason),
    publishedAt: iso(listing.publishedAt),
    expiresAt: iso(listing.expiresAt),
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
  };
}

function isPublicStatus(status: Listing['status']): status is PublicListing['status'] {
  return (PUBLIC_LISTING_STATUSES as readonly string[]).includes(status);
}

/**
 * The buyers' view, or undefined if buyers may not see the listing (not live, or the seller's
 * account is not active). Built field by field: the exact location, the hidden minimum price and
 * anything else private can never leak through it. Only processed (`ready`) media is included.
 * `distanceKm` is filled in per request.
 */
export function toPublicListing(
  record: PublicListingRecord,
  publicBaseUrl: string,
): PublicListing | undefined {
  const { listing } = record;
  if (!isPublicStatus(listing.status) || record.sellerStatus !== 'active') return undefined;
  if (
    listing.categoryId === null ||
    listing.title === null ||
    listing.description === null ||
    listing.condition === null ||
    listing.pricePaise === null ||
    listing.approxLocation === null ||
    listing.publishedAt === null
  ) {
    return undefined; // Impossible for a published listing (listings_complete_check).
  }
  const { photos, video } = splitMedia(record.media.filter((row) => row.status === 'ready'));
  const variant = (stored: StoredImageVariant) => ({
    url: publicMediaUrl(publicBaseUrl, stored.key),
    width: stored.width,
    height: stored.height,
  });
  const avatar = record.sellerAvatar;
  return {
    id: listing.id,
    status: listing.status,
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    purchaseYear: listing.purchaseYear,
    reasonForSelling: listing.reasonForSelling,
    details: listing.details,
    pricePaise: listing.pricePaise,
    openToOffers: listing.openToOffers,
    approxLocation: listing.approxLocation,
    locality: listing.locality,
    distanceKm: null,
    photos: photos.flatMap((row) =>
      row.variants === null || row.width === null || row.height === null
        ? []
        : [
            {
              id: row.id,
              width: row.width,
              height: row.height,
              variants: {
                thumb: variant(row.variants.thumb),
                medium: variant(row.variants.medium),
                large: variant(row.variants.large),
              },
            },
          ],
    ),
    video:
      video === null || video.muxPlaybackId === null || video.durationSeconds === null
        ? null
        : {
            id: video.id,
            playbackId: video.muxPlaybackId,
            durationSeconds: video.durationSeconds,
            streamUrl: muxStreamUrl(video.muxPlaybackId),
            thumbnailUrl: muxThumbnailUrl(video.muxPlaybackId),
          },
    seller: {
      id: listing.sellerId,
      displayName: record.sellerName ?? '',
      avatarUrl:
        avatar?.status === 'ready' && avatar.variants !== null
          ? publicMediaUrl(publicBaseUrl, avatar.variants.thumb.key)
          : null,
      memberSince: record.sellerSince.toISOString(),
      verified: record.sellerVerified,
      trust: trustSummaryOf(record.sellerTrust, {
        phoneVerified: record.sellerVerified,
        idVerified: record.sellerIdVerified,
      }),
    },
    publishedAt: listing.publishedAt.toISOString(),
  };
}

/** Great-circle distance in km, rounded to 0.1 km. */
export function distanceKm(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(to.lat - from.lat);
  const dLng = radians(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(from.lat)) * Math.cos(radians(to.lat)) * Math.sin(dLng / 2) ** 2;
  const km = 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
  return Math.round(km * 10) / 10;
}

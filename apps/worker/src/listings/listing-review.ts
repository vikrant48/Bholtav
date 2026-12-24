import type { AccountStatus, MediaPurpose, MediaStatus } from '@bholtav/shared-types';
import type { Listing } from '@bholtav/db';
import {
  type AttributeDefinition,
  ListingErrorCode,
  listingDetailsSchema,
  listingPublishRequirementsSchema,
  mergeAttributeSchemas,
} from '@bholtav/validation';

/** Why automatic moderation rejected a listing (`listing.rejected.*`). */
export type ListingRejectionReason = Extract<ListingErrorCode, `listing.rejected.${string}`>;

export interface ReviewCategory {
  readonly isActive: boolean;
  readonly attributeSchema: readonly AttributeDefinition[];
  /** True if the category has active sub-categories (listings go in a sub-category then). */
  readonly hasActiveChildren: boolean;
  readonly parent: {
    readonly isActive: boolean;
    readonly attributeSchema: readonly AttributeDefinition[];
  } | null;
}

export interface ReviewMedia {
  readonly id: string;
  readonly ownerId: string;
  readonly purpose: MediaPurpose;
  readonly status: MediaStatus;
}

/** Everything automatic moderation looks at, read in the moderation transaction. */
export interface ReviewSubject {
  readonly listing: Listing;
  readonly sellerStatus: AccountStatus | undefined;
  readonly category: ReviewCategory | undefined;
  /** The listing's media in position order. */
  readonly media: readonly ReviewMedia[];
}

/**
 * The basic checks of automatic moderation (Step 8). Returns null when they pass, or why the
 * listing is rejected. The API runs the same checks before it accepts a publish; this runs them
 * again because things change in between (a video fails, a category is switched off, a seller is
 * banned). The content and fraud checks of Step 19 (banned terms, NSFW photos, duplicate photos,
 * price far below market, new-account burst) run after these in `ListingModerationService`
 * (`decideListingModeration` in @bholtav/validation), as does the re-moderation of edits to live
 * listings.
 */
export function reviewListing(subject: ReviewSubject, now: Date): ListingRejectionReason | null {
  const { listing } = subject;
  if (subject.sellerStatus !== 'active') return ListingErrorCode.RejectedSellerInactive;

  const photos = subject.media.filter((item) => item.purpose === 'listing_photo');
  const video = subject.media.find((item) => item.purpose === 'listing_video');
  const complete = listingPublishRequirementsSchema.safeParse({
    categoryId: listing.categoryId,
    title: listing.title,
    description: listing.description,
    condition: listing.condition,
    pricePaise: listing.pricePaise,
    minPricePaise: listing.minPricePaise,
    location: listing.location,
    photoIds: photos.map((item) => item.id),
    videoId: video?.id ?? null,
  });
  const foreignMedia = subject.media.some(
    (item) =>
      item.ownerId !== listing.sellerId ||
      (item.purpose !== 'listing_photo' && item.purpose !== 'listing_video'),
  );
  if (!complete.success || foreignMedia) return ListingErrorCode.RejectedIncomplete;
  if (subject.media.some((item) => item.status !== 'ready')) {
    return ListingErrorCode.RejectedMediaNotReady;
  }

  const category = subject.category;
  if (
    category === undefined ||
    !category.isActive ||
    category.hasActiveChildren ||
    (category.parent !== null && !category.parent.isActive)
  ) {
    return ListingErrorCode.RejectedCategoryUnavailable;
  }
  const fields =
    category.parent === null
      ? category.attributeSchema
      : mergeAttributeSchemas(category.parent.attributeSchema, category.attributeSchema);
  if (!listingDetailsSchema(fields, { now }).safeParse(listing.details).success) {
    return ListingErrorCode.RejectedDetailsInvalid;
  }
  return null;
}

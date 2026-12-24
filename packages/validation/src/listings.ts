import { ITEM_CONDITIONS } from '@bholtav/shared-types';
import { z } from 'zod';
import { itemConditionSchema, listingStatusSchema } from './enums.js';
import {
  coordinatesQuerySchema,
  coordinatesSchema,
  latitudeSchema,
  longitudeSchema,
} from './geo.js';
import { mediaSchema } from './media.js';
import { ValidationMessage, type ValidationMessageKey, typeError } from './messages.js';
import { listingModerationSchema } from './moderation.js';
import { priceSchema } from './money.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';
import { localitySchema } from './profile.js';
import { trustSummarySchema } from './trust.js';

/*
 * Listings (brief §2 sell flow, Step 8).
 *
 * A draft is saved as the seller fills in the wizard, so every field of a draft may be missing.
 * Publishing checks the whole listing (`listingPublishRequirementsSchema` + media ready on the
 * server). A published listing must stay complete: edits to it are checked the same way.
 *
 * Privacy (brief §5): the exact location and the hidden minimum price are only ever sent to the
 * seller (`MyListing`). Everyone else gets `PublicListing`: an approximate location (~1 km grid)
 * and no minimum price, no exact location, no phone number.
 */

export const MIN_LISTING_TITLE_LENGTH = 5;
export const MAX_LISTING_TITLE_LENGTH = 80;
export const MIN_LISTING_DESCRIPTION_LENGTH = 20;
export const MAX_LISTING_DESCRIPTION_LENGTH = 4000;
export const MAX_REASON_FOR_SELLING_LENGTH = 300;
export const MIN_PURCHASE_YEAR = 1950;
/** Photos per listing (brief §2: 3–10). */
export const MIN_LISTING_PHOTOS = 3;
export const MAX_LISTING_PHOTOS = 10;
/** Category details per listing (far more than any category has; bounds untrusted input). */
export const MAX_LISTING_DETAIL_KEYS = 60;
/**
 * Default number of days a listing stays active before it expires (the seller can renew it).
 * The services read the value from their configuration (`LISTING_ACTIVE_DAYS`).
 */
export const DEFAULT_LISTING_ACTIVE_DAYS = 30;

/** The current year in India (IST): a purchase on 1 January counts from midnight IST. */
function currentYearIst(now: Date = new Date()): number {
  return new Date(now.getTime() + 5.5 * 3600_000).getUTCFullYear();
}

/** A stored null counts as "not filled in" (the schema's "required" message). */
function required<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === null ? undefined : value), schema);
}

/** Empty or blank text is the same as "not filled in" (null). */
function optionalText(maxLength: number, tooLong: ValidationMessageKey) {
  return z
    .string({ error: ValidationMessage.Invalid })
    .trim()
    .max(maxLength, { error: tooLong })
    .transform((value) => (value === '' ? null : value))
    .nullable();
}

const purchaseYearSchema = z
  .number({ error: ValidationMessage.ListingPurchaseYearInvalid })
  .int({ error: ValidationMessage.ListingPurchaseYearInvalid })
  .min(MIN_PURCHASE_YEAR, { error: ValidationMessage.ListingPurchaseYearInvalid })
  .refine((year) => year <= currentYearIst(), {
    error: ValidationMessage.ListingPurchaseYearInvalid,
  });

const photoIdsSchema = z
  .array(z.uuid({ error: ValidationMessage.Invalid }), { error: ValidationMessage.Invalid })
  .max(MAX_LISTING_PHOTOS, { error: ValidationMessage.ListingPhotosTooMany })
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
    error: ValidationMessage.ListingPhotosDuplicate,
  });

/**
 * Category details as sent by a client: checked against the category's attribute schema on the
 * server (`listingDetailsSchema`), here only bounded.
 */
const detailsInputSchema = z
  .record(z.string().max(64), z.unknown(), { error: ValidationMessage.ListingDetailsInvalid })
  .refine((details) => Object.keys(details).length <= MAX_LISTING_DETAIL_KEYS, {
    error: ValidationMessage.ListingDetailsInvalid,
  });

/**
 * Create a draft (POST /v1/listings) or change a listing (PATCH /v1/listings/{id}). Every field is
 * optional: a field left out keeps its value, null (or empty text) clears it.
 */
export const writeListingSchema = z
  .strictObject(
    {
      /** A sub-category without children of its own (see GET /v1/categories). */
      categoryId: z.uuid({ error: ValidationMessage.Invalid }).nullable().optional(),
      title: optionalText(
        MAX_LISTING_TITLE_LENGTH,
        ValidationMessage.ListingTitleTooLong,
      ).optional(),
      description: optionalText(
        MAX_LISTING_DESCRIPTION_LENGTH,
        ValidationMessage.ListingDescriptionTooLong,
      ).optional(),
      condition: itemConditionSchema.nullable().optional(),
      purchaseYear: purchaseYearSchema.nullable().optional(),
      reasonForSelling: optionalText(
        MAX_REASON_FOR_SELLING_LENGTH,
        ValidationMessage.ListingReasonTooLong,
      ).optional(),
      /** The category's fields (brand, RAM, year, km driven, ...). Replaces all details. */
      details: detailsInputSchema.optional(),
      /** Asking price in paise (whole rupees). */
      pricePaise: priceSchema.nullable().optional(),
      openToOffers: z.boolean({ error: ValidationMessage.Invalid }).optional(),
      /**
       * Hidden minimum price in paise: offers whose maximum is below it are declined automatically.
       * Never shown to buyers. At most the asking price.
       */
      minPricePaise: priceSchema.nullable().optional(),
      /** Exact point (GPS or map pin). Private: buyers only see an area of about 1 km. */
      location: coordinatesSchema.nullable().optional(),
      /** Area name shown to buyers, e.g. "Andheri West, Mumbai". */
      locality: localitySchema
        .transform((value) => (value === '' ? null : value))
        .nullable()
        .optional(),
      /** Photo media IDs (purpose `listing_photo`) in display order. Replaces all photos. */
      photoIds: photoIdsSchema.optional(),
      /** The video's media ID (purpose `listing_video`). */
      videoId: z.uuid({ error: ValidationMessage.Invalid }).nullable().optional(),
    },
    { error: ValidationMessage.Invalid },
  )
  .superRefine((value, context) => {
    if (
      typeof value.minPricePaise === 'number' &&
      typeof value.pricePaise === 'number' &&
      value.minPricePaise > value.pricePaise
    ) {
      context.addIssue({
        code: 'custom',
        path: ['minPricePaise'],
        message: ValidationMessage.ListingMinPriceAbovePrice,
      });
    }
  })
  .meta({ id: 'WriteListingRequest' });
export type WriteListingRequest = z.output<typeof writeListingSchema>;

/**
 * What a listing needs before it can be published (and keep while published), apart from the
 * category details (checked against the category) and the media being processed (server only).
 * Used by the sell wizard's preview and by the API on the stored listing.
 */
export const listingPublishRequirementsSchema = z
  .object({
    categoryId: required(
      z.uuid({
        error: typeError(ValidationMessage.ListingCategoryRequired, ValidationMessage.Invalid),
      }),
    ),
    title: required(
      z
        .string({
          error: typeError(ValidationMessage.ListingTitleRequired, ValidationMessage.Invalid),
        })
        .min(MIN_LISTING_TITLE_LENGTH, { error: ValidationMessage.ListingTitleTooShort })
        .max(MAX_LISTING_TITLE_LENGTH, { error: ValidationMessage.ListingTitleTooLong }),
    ),
    description: required(
      z
        .string({
          error: typeError(ValidationMessage.ListingDescriptionRequired, ValidationMessage.Invalid),
        })
        .min(MIN_LISTING_DESCRIPTION_LENGTH, {
          error: ValidationMessage.ListingDescriptionTooShort,
        })
        .max(MAX_LISTING_DESCRIPTION_LENGTH, {
          error: ValidationMessage.ListingDescriptionTooLong,
        }),
    ),
    condition: required(
      z.enum(ITEM_CONDITIONS, {
        error: typeError(ValidationMessage.ListingConditionRequired, ValidationMessage.EnumInvalid),
      }),
    ),
    pricePaise: required(
      z
        .number({
          error: typeError(ValidationMessage.PriceRequired, ValidationMessage.PriceInvalid),
        })
        .pipe(priceSchema),
    ),
    minPricePaise: priceSchema.nullable(),
    location: required(
      z.object(
        { lat: latitudeSchema, lng: longitudeSchema },
        { error: typeError(ValidationMessage.ListingLocationRequired, ValidationMessage.Invalid) },
      ),
    ),
    photoIds: z
      .array(z.uuid())
      .min(MIN_LISTING_PHOTOS, { error: ValidationMessage.ListingPhotosTooFew })
      .max(MAX_LISTING_PHOTOS, { error: ValidationMessage.ListingPhotosTooMany }),
    videoId: required(
      z.uuid({
        error: typeError(ValidationMessage.ListingVideoRequired, ValidationMessage.Invalid),
      }),
    ),
  })
  .superRefine((value, context) => {
    if (value.minPricePaise !== null && value.minPricePaise > value.pricePaise) {
      context.addIssue({
        code: 'custom',
        path: ['minPricePaise'],
        message: ValidationMessage.ListingMinPriceAbovePrice,
      });
    }
  });
export type ListingPublishRequirements = z.input<typeof listingPublishRequirementsSchema>;

/** Codes the listing endpoints return (and the reasons automatic moderation gives). */
export const ListingErrorCode = {
  NotFound: 'listing.not_found',
  /** The action is not possible in the listing's current status (e.g. editing a sold listing). */
  InvalidState: 'listing.invalid_state',
  /** Only expired listings (or active ones about to expire) can be renewed. */
  NotRenewable: 'listing.not_renewable',
  /** Too many drafts; publish or delete some first. */
  TooManyDrafts: 'listing.too_many_drafts',
  /**
   * Rejection reasons of the basic checks (`rejectionReason`): the seller can fix the listing and
   * publish again. Moderation rejections use `SELLER_MODERATION_REASONS` (`moderation.*`).
   */
  RejectedIncomplete: 'listing.rejected.incomplete',
  RejectedMediaNotReady: 'listing.rejected.media_not_ready',
  RejectedCategoryUnavailable: 'listing.rejected.category_unavailable',
  RejectedDetailsInvalid: 'listing.rejected.details_invalid',
  RejectedSellerInactive: 'listing.rejected.seller_inactive',
} as const;
export type ListingErrorCode = (typeof ListingErrorCode)[keyof typeof ListingErrorCode];

/** How many days before expiry an active listing can already be renewed. */
export const RENEW_WINDOW_DAYS = 3;

// ── Responses ───────────────────────────────────────────────────────────────

const timestampSchema = z.iso.datetime({ offset: true });

/** A stored value of a category field. */
const detailValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);
const detailsSchema = z.record(z.string(), detailValueSchema);

/** The seller's own view of a listing: everything, including the private fields. */
export const myListingSchema = z
  .object({
    id: z.uuid(),
    status: listingStatusSchema,
    categoryId: z.uuid().nullable(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    condition: itemConditionSchema.nullable(),
    purchaseYear: z.number().int().nullable(),
    reasonForSelling: z.string().nullable(),
    details: detailsSchema,
    pricePaise: z.number().int().nullable(),
    openToOffers: z.boolean(),
    /** Private: never shown to buyers. */
    minPricePaise: z.number().int().nullable(),
    /** Private: the exact point. */
    location: coordinatesSchema.nullable(),
    /** What buyers see: the location rounded to a ~1 km grid. */
    approxLocation: coordinatesSchema.nullable(),
    locality: z.string().nullable(),
    /** Photos in display order, with their processing status. */
    photos: z.array(mediaSchema),
    video: mediaSchema.nullable(),
    viewCount: z.number().int().nonnegative(),
    /**
     * Why the listing was rejected (a `listing.rejected.*` or `moderation.*` code) or removed by
     * moderation (`moderation.*`), or null.
     */
    rejectionReason: z.string().nullable(),
    /** Under review / rejected / removed, with the reason to translate (Step 19). */
    moderation: listingModerationSchema,
    submittedAt: timestampSchema.nullable(),
    publishedAt: timestampSchema.nullable(),
    expiresAt: timestampSchema.nullable(),
    soldAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'MyListing' });
export type MyListing = z.output<typeof myListingSchema>;

/** One row of "My listings". */
export const myListingSummarySchema = z
  .object({
    id: z.uuid(),
    status: listingStatusSchema,
    title: z.string().nullable(),
    pricePaise: z.number().int().nullable(),
    /** Thumbnail of the first processed photo. */
    coverPhotoUrl: z.url().nullable(),
    viewCount: z.number().int().nonnegative(),
    rejectionReason: z.string().nullable(),
    /** Under review / rejected / removed, with the reason to translate (Step 19). */
    moderation: listingModerationSchema,
    publishedAt: timestampSchema.nullable(),
    expiresAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'MyListingSummary' });
export type MyListingSummary = z.output<typeof myListingSummarySchema>;

export const myListingsPageSchema = cursorPageSchema(myListingSummarySchema).meta({
  id: 'MyListingsPage',
});
export type MyListingsPage = z.output<typeof myListingsPageSchema>;

/** Statuses "My listings" can filter by (archived listings were deleted by the seller). */
export const MY_LISTING_STATUSES = [
  'draft',
  'pending_review',
  'active',
  'reserved',
  'sold',
  'rejected',
  'removed',
  'expired',
] as const;

/** GET /v1/me/listings: newest first, optionally one status. */
export const myListingsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(MY_LISTING_STATUSES, { error: ValidationMessage.EnumInvalid }).optional(),
});
export type MyListingsQuery = z.output<typeof myListingsQuerySchema>;

/** Statuses a listing can have while buyers can open it. */
export const PUBLIC_LISTING_STATUSES = ['active', 'reserved', 'sold'] as const;

const publicImageVariantSchema = z.object({
  url: z.url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

/** A listing as buyers see it. Never contains the exact location or the hidden minimum price. */
export const publicListingSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(PUBLIC_LISTING_STATUSES),
    categoryId: z.uuid(),
    title: z.string(),
    description: z.string(),
    condition: itemConditionSchema,
    purchaseYear: z.number().int().nullable(),
    reasonForSelling: z.string().nullable(),
    details: detailsSchema,
    pricePaise: z.number().int(),
    openToOffers: z.boolean(),
    /** The location rounded to a ~1 km grid (never the exact point). */
    approxLocation: coordinatesSchema,
    locality: z.string().nullable(),
    /** From the `lat`/`lng` given in the query to the approximate location, in km (0.1 km). */
    distanceKm: z.number().nonnegative().nullable(),
    photos: z.array(
      z.object({
        id: z.uuid(),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        variants: z.object({
          thumb: publicImageVariantSchema,
          medium: publicImageVariantSchema,
          large: publicImageVariantSchema,
        }),
      }),
    ),
    video: z
      .object({
        id: z.uuid(),
        playbackId: z.string(),
        durationSeconds: z.number().nonnegative(),
        streamUrl: z.url(),
        thumbnailUrl: z.url(),
      })
      .nullable(),
    seller: z.object({
      id: z.uuid(),
      displayName: z.string(),
      avatarUrl: z.url().nullable(),
      memberSince: timestampSchema,
      /** A verified phone number (the number itself is never shared). */
      verified: z.boolean(),
      /** Trust Score, badges and ratings (Step 18). */
      trust: trustSummarySchema,
    }),
    publishedAt: timestampSchema,
  })
  .meta({ id: 'PublicListing' });
export type PublicListing = z.output<typeof publicListingSchema>;

/** GET /v1/listings/{id}: optionally the buyer's position, for `distanceKm` (both or neither). */
export const publicListingQuerySchema = coordinatesQuerySchema
  .partial()
  .refine((value) => (value.lat === undefined) === (value.lng === undefined), {
    error: ValidationMessage.Invalid,
    path: ['lng'],
  });
export type PublicListingQuery = z.output<typeof publicListingQuerySchema>;

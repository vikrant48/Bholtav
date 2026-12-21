import { z } from 'zod';
import { itemConditionSchema } from './enums.js';
import { ValidationMessage } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';

/*
 * Favourites (Step 13): listings a signed-in user saved. Every endpoint is under `/v1/me/favorites`
 * and only ever touches the caller's own rows.
 *
 * A saved listing may since have been sold, deleted or taken down. The list keeps it so the user
 * can remove it, but a listing buyers can no longer open is shown as `unavailable` with nothing but
 * its ID, title and status (brief §5: nothing private, nothing that is no longer public).
 */

/** Most listings one user can save. */
export const MAX_FAVORITES_PER_USER = 500;
/** Most listing IDs in one `GET /v1/me/favorites/status` request (one page of results). */
export const MAX_FAVORITE_STATUS_IDS = 50;

/** Error codes of the favourites endpoints (besides validation errors and `listing.not_found`). */
export const FavoriteErrorCode = {
  /** Sellers cannot save their own listing. */
  OwnListing: 'favorite.own_listing',
  /** The user already saved MAX_FAVORITES_PER_USER listings. */
  LimitReached: 'favorite.limit_reached',
} as const;
export type FavoriteErrorCode = (typeof FavoriteErrorCode)[keyof typeof FavoriteErrorCode];

/** A saved listing's status: a public status, or `unavailable` for anything else. */
export const SAVED_LISTING_STATUSES = ['active', 'reserved', 'sold', 'unavailable'] as const;
export type SavedListingStatus = (typeof SAVED_LISTING_STATUSES)[number];

const timestampSchema = z.iso.datetime({ offset: true });

/**
 * A listing as shown in the favourites and recently viewed lists. For `unavailable` listings every
 * field but `id`, `title` and `status` is null (checked).
 */
export const savedListingSchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    status: z.enum(SAVED_LISTING_STATUSES),
    pricePaise: z.number().int().nullable(),
    openToOffers: z.boolean().nullable(),
    condition: itemConditionSchema.nullable(),
    /** Medium-size cover photo. */
    coverPhoto: z
      .object({
        url: z.url(),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .nullable(),
    locality: z.string().nullable(),
    publishedAt: timestampSchema.nullable(),
  })
  .superRefine((listing, ctx) => {
    const detail = [
      listing.pricePaise,
      listing.openToOffers,
      listing.condition,
      listing.coverPhoto,
      listing.locality,
      listing.publishedAt,
    ];
    if (listing.status === 'unavailable') {
      if (detail.some((value) => value !== null)) {
        ctx.addIssue({ code: 'custom', message: ValidationMessage.Invalid, path: ['status'] });
      }
    } else if (
      listing.pricePaise === null ||
      listing.openToOffers === null ||
      listing.condition === null ||
      listing.publishedAt === null
    ) {
      ctx.addIssue({ code: 'custom', message: ValidationMessage.Invalid, path: ['status'] });
    }
  })
  .meta({ id: 'SavedListing' });
export type SavedListing = z.output<typeof savedListingSchema>;

/** One saved listing. */
export const favoriteSchema = z
  .object({
    listing: savedListingSchema,
    savedAt: timestampSchema,
    /** The asking price when it was saved (paise). */
    priceAtSavePaise: z.number().int(),
    /** The current price is below the price when it was saved (false when unavailable). */
    priceDropped: z.boolean(),
  })
  .meta({ id: 'Favorite' });
export type Favorite = z.output<typeof favoriteSchema>;

/** GET /v1/me/favorites: newest first. */
export const favoritesPageSchema = cursorPageSchema(favoriteSchema).meta({ id: 'FavoritesPage' });
export type FavoritesPage = z.output<typeof favoritesPageSchema>;

/** GET /v1/me/favorites query. */
export const favoritesQuerySchema = paginationQuerySchema;
export type FavoritesQuery = z.output<typeof favoritesQuerySchema>;

/** `ids`: listing IDs, comma-separated (or the parameter repeated), 1 to MAX_FAVORITE_STATUS_IDS. */
const listingIdsParam = z
  .union([z.string(), z.array(z.string())], { error: ValidationMessage.Invalid })
  .transform((value) => (Array.isArray(value) ? value.join(',') : value))
  .pipe(z.string().max(MAX_FAVORITE_STATUS_IDS * 40, { error: ValidationMessage.Invalid }))
  .transform((text) => [
    ...new Set(
      text
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length > 0),
    ),
  ])
  .pipe(
    z
      .array(z.uuid({ error: ValidationMessage.Invalid }))
      .min(1, { error: ValidationMessage.Invalid })
      .max(MAX_FAVORITE_STATUS_IDS, { error: ValidationMessage.Invalid }),
  );

/** GET /v1/me/favorites/status?ids=…: which of these listings the user saved. */
export const favoriteStatusQuerySchema = z.object(
  { ids: listingIdsParam },
  { error: ValidationMessage.Invalid },
);
export type FavoriteStatusQuery = z.output<typeof favoriteStatusQuerySchema>;

export const favoriteStatusSchema = z
  .object({
    /** The asked-for listing IDs that the user saved. */
    savedIds: z.array(z.uuid()),
  })
  .meta({ id: 'FavoriteStatus' });
export type FavoriteStatus = z.output<typeof favoriteStatusSchema>;

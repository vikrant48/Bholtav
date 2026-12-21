import { z } from 'zod';
import { savedListingSchema } from './favorites.js';
import { ValidationMessage } from './messages.js';

/*
 * Recently viewed listings (Step 13), stored on the account: the same list on every device. Only
 * listings buyers can still open are returned.
 */

/** Listings kept per user (older ones are dropped). */
export const RECENTLY_VIEWED_LIMIT = 50;
/** Views older than this are deleted. */
export const RECENTLY_VIEWED_RETENTION_DAYS = 90;

/** POST /v1/me/recently-viewed: record that the user opened a listing. */
export const recentlyViewedCreateSchema = z.strictObject(
  { listingId: z.uuid({ error: ValidationMessage.Invalid }) },
  { error: ValidationMessage.Invalid },
);
export type RecentlyViewedCreateRequest = z.output<typeof recentlyViewedCreateSchema>;

const timestampSchema = z.iso.datetime({ offset: true });

export const recentlyViewedItemSchema = z
  .object({
    /** Always a public listing (`active`, `reserved` or `sold`). */
    listing: savedListingSchema,
    viewedAt: timestampSchema,
  })
  .meta({ id: 'RecentlyViewedItem' });
export type RecentlyViewedItem = z.output<typeof recentlyViewedItemSchema>;

/** GET /v1/me/recently-viewed: newest first, at most RECENTLY_VIEWED_LIMIT. */
export const recentlyViewedListSchema = z
  .object({ items: z.array(recentlyViewedItemSchema).max(RECENTLY_VIEWED_LIMIT) })
  .meta({ id: 'RecentlyViewedList' });
export type RecentlyViewedList = z.output<typeof recentlyViewedListSchema>;

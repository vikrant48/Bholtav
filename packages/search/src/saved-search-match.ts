import { z } from 'zod';
import type { ListingSearchDocument } from './listing-document.js';
import { buildListingMatchQuery, type ListingMatchParams } from './listing-query.js';

/*
 * Matching new listings against saved searches (Step 13), as pure functions so they can be
 * unit-tested without a cluster. The API stores a saved search's resolved filters
 * (`ListingMatchParams`) in PostgreSQL (`saved_searches.search_params`); the worker indexes them as
 * percolator queries and percolates each newly published listing against them.
 */

const MAX_TEXT_LENGTH = 200;
const MAX_ATTRIBUTE_FILTERS = 20;
const MAX_ATTRIBUTE_VALUES = 50;

/**
 * `saved_searches.search_params` as read back from the database. Checked, because the worker builds
 * a query from it.
 */
export const listingMatchParamsSchema = z.object({
  text: z.string().min(1).max(MAX_TEXT_LENGTH).optional(),
  categoryId: z.uuid().optional(),
  attributes: z
    .array(
      z.object({
        key: z.string().min(1).max(64),
        values: z.array(z.string().min(1).max(100)).min(1).max(MAX_ATTRIBUTE_VALUES).optional(),
        min: z.number().optional(),
        max: z.number().optional(),
      }),
    )
    .max(MAX_ATTRIBUTE_FILTERS)
    .optional(),
  priceMin: z.number().int().nonnegative().optional(),
  priceMax: z.number().int().nonnegative().optional(),
  conditions: z.array(z.string().min(1).max(32)).max(10).optional(),
  verifiedOnly: z.boolean().optional(),
  origin: z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .optional(),
  radiusKm: z.number().positive().max(20_000).optional(),
  excludeSellerId: z.uuid().optional(),
}) satisfies z.ZodType<ListingMatchParams>;

/** One saved search in the percolator index. */
export interface SavedSearchDocument {
  readonly query: Record<string, unknown>;
  readonly savedSearchId: string;
  readonly userId: string;
}

/** The percolator document of a saved search. */
export function toSavedSearchDocument(input: {
  readonly savedSearchId: string;
  readonly userId: string;
  readonly params: ListingMatchParams;
}): SavedSearchDocument {
  return {
    query: buildListingMatchQuery(input.params),
    savedSearchId: input.savedSearchId,
    userId: input.userId,
  };
}

/** Saved searches read per percolate request; page with `searchAfter`. */
export const SAVED_SEARCH_PERCOLATE_PAGE_SIZE = 500;

/**
 * The `search` body that finds the saved searches a listing matches, in `savedSearchId` order
 * (page with the last ID as `searchAfter`). The seller's own saved searches are left out.
 */
export function buildSavedSearchPercolateBody(
  document: ListingSearchDocument,
  options: { readonly size?: number; readonly searchAfter?: string | undefined } = {},
): Record<string, unknown> {
  return {
    query: {
      bool: {
        filter: [{ percolate: { field: 'query', document } }],
        must_not: [{ term: { userId: document.sellerId } }],
      },
    },
    sort: [{ savedSearchId: { order: 'asc' } }],
    ...(options.searchAfter === undefined ? {} : { search_after: [options.searchAfter] }),
    size: options.size ?? SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
    _source: { includes: ['savedSearchId', 'userId'] },
    track_total_hits: false,
  };
}

/** A saved search a listing matched. */
export interface SavedSearchPercolateHit {
  readonly savedSearchId: string;
  readonly userId: string;
}

/** Reads a response of `buildSavedSearchPercolateBody` (malformed hits are skipped). */
export function parseSavedSearchPercolateResponse(body: unknown): SavedSearchPercolateHit[] {
  const hits = (body as { hits?: { hits?: unknown } } | null)?.hits?.hits;
  if (!Array.isArray(hits)) return [];
  return hits.flatMap((hit): SavedSearchPercolateHit[] => {
    const source = (hit as { _source?: unknown } | null)?._source as
      { savedSearchId?: unknown; userId?: unknown } | undefined;
    return typeof source?.savedSearchId === 'string' && typeof source.userId === 'string'
      ? [{ savedSearchId: source.savedSearchId, userId: source.userId }]
      : [];
  });
}

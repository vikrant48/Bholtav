import {
  LISTINGS_INDEX_VERSION,
  listingFieldMappings,
  listingsIndexSettings,
  type ListingsIndexOptions,
} from './listings-index.js';

/**
 * The saved-searches index (Step 13): one document per saved search with alerts on, holding its
 * match query as a `percolator` field. When a listing is published, the worker "percolates" the
 * listing's search document against this index to find every saved search it matches, instead of
 * running every saved search.
 *
 * Percolator queries are parsed when they are indexed, against this index's own mapping, so it has
 * the listing fields with the same analyzers (synonyms included) as the listings index. Rebuild it
 * (`pnpm search:reindex`) whenever SAVED_SEARCHES_INDEX_VERSION or LISTINGS_INDEX_VERSION changes:
 * the concrete index name carries both versions, so `isCurrentSavedSearchesIndex` tells whether the
 * index behind the alias is stale.
 *
 * Readers and writers use the alias `<prefix>-saved-searches`, which points at one concrete index
 * `<prefix>-saved-searches-v<version>-l<listings version>-<timestamp>`.
 */
export const SAVED_SEARCHES_INDEX_VERSION = 1;

export function savedSearchesAlias(prefix: string): string {
  return `${prefix}-saved-searches`;
}

/** Pattern matching every concrete saved-searches index of this prefix (any version). */
export function savedSearchesIndexPattern(prefix: string): string {
  return `${prefix}-saved-searches-v*`;
}

function currentVersionPrefix(prefix: string): string {
  return `${prefix}-saved-searches-v${String(SAVED_SEARCHES_INDEX_VERSION)}-l${String(LISTINGS_INDEX_VERSION)}-`;
}

/** A new concrete index name, unique per second. */
export function newSavedSearchesIndexName(prefix: string, now: Date = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
  return `${currentVersionPrefix(prefix)}${stamp}`;
}

/** Whether a concrete index was built with the current saved-searches and listings versions. */
export function isCurrentSavedSearchesIndex(prefix: string, index: string): boolean {
  return index.startsWith(currentVersionPrefix(prefix));
}

/** Body for `indices.create`: the listing fields plus the stored query and its owner. */
export function savedSearchesIndexBody(
  options: ListingsIndexOptions = {},
): Record<string, unknown> {
  return {
    settings: listingsIndexSettings(options),
    mappings: {
      dynamic: 'strict',
      properties: {
        ...listingFieldMappings(),
        /** The saved search's match query (`buildListingMatchQuery`). */
        query: { type: 'percolator' },
        savedSearchId: { type: 'keyword' },
        userId: { type: 'keyword' },
      },
    },
  };
}

export { createSearchClient, searchErrorStatus } from './client.js';
export type { SearchClient, SearchClientOptions } from './client.js';
export { searchEnvSchema, searchEnvShape, type SearchEnv } from './env.js';
export {
  createListingsIndex,
  createSavedSearchesIndex,
  deleteUnusedListingsIndices,
  deleteUnusedSavedSearchesIndices,
  ensureListingsAlias,
  ensureSavedSearchesAlias,
  listingsAliasTargets,
  savedSearchesAliasTargets,
  switchListingsAlias,
  switchSavedSearchesAlias,
} from './index-admin.js';
export {
  attributeEntries,
  INDEXED_LISTING_STATUSES,
  toListingSearchDocument,
  type GeoPoint,
  type ListingAttributeEntry,
  type ListingIndexSource,
  type ListingSearchDocument,
} from './listing-document.js';
export {
  LISTINGS_INDEX_VERSION,
  listingFieldMappings,
  listingsAlias,
  listingsIndexBody,
  listingsIndexPattern,
  listingsIndexSettings,
  newListingsIndexName,
  type ListingsIndexOptions,
} from './listings-index.js';
export {
  isCurrentSavedSearchesIndex,
  newSavedSearchesIndexName,
  SAVED_SEARCHES_INDEX_VERSION,
  savedSearchesAlias,
  savedSearchesIndexBody,
  savedSearchesIndexPattern,
} from './saved-searches-index.js';
export {
  buildSavedSearchPercolateBody,
  listingMatchParamsSchema,
  parseSavedSearchPercolateResponse,
  SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
  toSavedSearchDocument,
  type SavedSearchDocument,
  type SavedSearchPercolateHit,
} from './saved-search-match.js';
export { SEARCH_SYNONYMS } from './synonyms.js';
export {
  buildListingMatchQuery,
  buildListingSearchBody,
  LISTING_CARD_SOURCE_FIELDS,
  parseListingSearchResponse,
  sortClauses,
  textQuery,
  TRACK_TOTAL_HITS_UP_TO,
} from './listing-query.js';
export type {
  CountedValue,
  FacetAttribute,
  GeoOrigin,
  ListingCardSource,
  ListingMatchParams,
  ListingSearchHit,
  ListingSearchParams,
  ListingSortName,
  ParsedFacets,
  ParsedListingSearch,
  PostedWithinWindow,
  ResolvedAttributeFilter,
} from './listing-query.js';

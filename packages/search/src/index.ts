export { createSearchClient, searchErrorStatus } from './client.js';
export type { SearchClient, SearchClientOptions } from './client.js';
export { searchEnvSchema, searchEnvShape, type SearchEnv } from './env.js';
export {
  createListingsIndex,
  deleteUnusedListingsIndices,
  ensureListingsAlias,
  listingsAliasTargets,
  switchListingsAlias,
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
  listingsAlias,
  listingsIndexBody,
  listingsIndexPattern,
  newListingsIndexName,
  type ListingsIndexOptions,
} from './listings-index.js';
export { SEARCH_SYNONYMS } from './synonyms.js';

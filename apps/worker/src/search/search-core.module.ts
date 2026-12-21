import { Module } from '@nestjs/common';
import { ListingIndexer } from './listing-indexer.service.js';
import { ListingReindexService } from './listing-reindex.service.js';
import { SavedSearchIndexRepository } from './saved-search-index.repository.js';
import { SavedSearchIndexer } from './saved-search-indexer.service.js';
import { SavedSearchReindexService } from './saved-search-reindex.service.js';
import {
  SearchClientShutdown,
  searchClientProvider,
  SEARCH_CLIENT,
} from './search-client.provider.js';
import { SearchRepository } from './search.repository.js';

/**
 * The OpenSearch client, the indexers and the reindexes of the listings and saved-searches indices
 * (shared by the worker and the CLI).
 */
@Module({
  providers: [
    searchClientProvider,
    SearchClientShutdown,
    SearchRepository,
    ListingIndexer,
    ListingReindexService,
    SavedSearchIndexRepository,
    SavedSearchIndexer,
    SavedSearchReindexService,
  ],
  exports: [
    SEARCH_CLIENT,
    SearchRepository,
    ListingIndexer,
    ListingReindexService,
    SavedSearchIndexer,
    SavedSearchReindexService,
  ],
})
export class SearchCoreModule {}

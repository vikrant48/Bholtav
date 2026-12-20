import { Module } from '@nestjs/common';
import { ListingIndexer } from './listing-indexer.service.js';
import { ListingReindexService } from './listing-reindex.service.js';
import {
  SearchClientShutdown,
  searchClientProvider,
  SEARCH_CLIENT,
} from './search-client.provider.js';
import { SearchRepository } from './search.repository.js';

/** The OpenSearch client, the indexer and the reindex (shared by the worker and the CLI). */
@Module({
  providers: [
    searchClientProvider,
    SearchClientShutdown,
    SearchRepository,
    ListingIndexer,
    ListingReindexService,
  ],
  exports: [SEARCH_CLIENT, ListingIndexer, ListingReindexService],
})
export class SearchCoreModule {}

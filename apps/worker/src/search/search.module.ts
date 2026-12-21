import { Module } from '@nestjs/common';
import {
  SavedSearchesIndexGuard,
  SavedSearchIndexingProcessor,
} from './saved-search-indexing.processor.js';
import { SearchCoreModule } from './search-core.module.js';
import { SearchProcessor } from './search.processor.js';

/**
 * Listing search indexing from outbox events, and the reindex job (brief Step 10); the
 * saved-searches percolator index from saved-search events (Step 13).
 */
@Module({
  imports: [SearchCoreModule],
  providers: [SearchProcessor, SavedSearchesIndexGuard, SavedSearchIndexingProcessor],
  exports: [SearchCoreModule, SavedSearchesIndexGuard],
})
export class SearchModule {}

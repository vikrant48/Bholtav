import { Module } from '@nestjs/common';
import { SearchCoreModule } from './search-core.module.js';
import { SearchProcessor } from './search.processor.js';

/** Listing search indexing from outbox events, and the reindex job (brief Step 10). */
@Module({
  imports: [SearchCoreModule],
  providers: [SearchProcessor],
  exports: [SearchCoreModule],
})
export class SearchModule {}

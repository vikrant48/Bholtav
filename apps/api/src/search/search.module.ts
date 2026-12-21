import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module.js';
import { ListingSearchService } from './listing-search.service.js';
import {
  SEARCH_CLIENT,
  SearchClientShutdown,
  searchClientProvider,
} from './search-client.provider.js';
import { SearchCache } from './search.cache.js';
import { FeedController, SearchController } from './search.controller.js';
import { SearchRepository } from './search.repository.js';
import { SitemapController } from './sitemap.controller.js';
import { SitemapService } from './sitemap.service.js';

/** Listing search, the home feed (Step 11) and sitemap data (Step 12) from OpenSearch. */
@Module({
  imports: [CategoriesModule],
  controllers: [SearchController, FeedController, SitemapController],
  providers: [
    searchClientProvider,
    SearchClientShutdown,
    SearchCache,
    SearchRepository,
    ListingSearchService,
    SitemapService,
  ],
  exports: [SEARCH_CLIENT],
})
export class SearchModule {}

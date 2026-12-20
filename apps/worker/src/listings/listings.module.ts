import { Module } from '@nestjs/common';
import { ListingCache } from './listing-cache.js';
import { ListingExpiryService } from './listing-expiry.service.js';
import { ListingModerationService } from './listing-moderation.service.js';
import { ListingViewsService } from './listing-views.service.js';
import { ListingsProcessor } from './listings.processor.js';
import { ListingsRepository } from './listings.repository.js';

/** Listing moderation (basic checks), expiry and view counts (brief Step 8). */
@Module({
  providers: [
    ListingsRepository,
    ListingCache,
    ListingModerationService,
    ListingExpiryService,
    ListingViewsService,
    ListingsProcessor,
  ],
})
export class ListingsModule {}

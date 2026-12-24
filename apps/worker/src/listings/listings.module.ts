import { Module } from '@nestjs/common';
import { ModerationCoreModule } from '../moderation/moderation-core.module.js';
import { MarketplaceSettingsModule } from '../offers/marketplace-settings.module.js';
import { ListingCache } from './listing-cache.js';
import { ListingExpiryService } from './listing-expiry.service.js';
import { ListingModerationService } from './listing-moderation.service.js';
import { ListingViewsService } from './listing-views.service.js';
import { ListingsProcessor } from './listings.processor.js';
import { ListingsRepository } from './listings.repository.js';

/**
 * Listing moderation (Step 8 basic checks; Step 19 content and fraud checks, re-moderation of
 * edits), expiry and view counts.
 */
@Module({
  imports: [ModerationCoreModule, MarketplaceSettingsModule],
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

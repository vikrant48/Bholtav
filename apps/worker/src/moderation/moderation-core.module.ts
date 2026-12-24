import { Module } from '@nestjs/common';
import { SearchCoreModule } from '../search/search-core.module.js';
import { BannedTermsService } from './banned-terms.service.js';
import { ImageChecksService } from './image-checks.service.js';
import { IMAGE_MODERATION_PROVIDER, imageModerationProvider } from './image-moderation.provider.js';
import { ListingSignalsService } from './listing-signals.service.js';
import { MarketPriceService } from './market-price.service.js';
import { ModerationSettingsService } from './moderation-settings.service.js';
import { ModerationRepository } from './moderation.repository.js';

/**
 * The building blocks of automatic moderation (Step 19), shared by the media jobs (photo checks)
 * and the listing review: the image moderation provider (AWS Rekognition, or none locally), the
 * settings, banned terms, market prices (OpenSearch) and the signals of a listing review.
 */
@Module({
  imports: [SearchCoreModule],
  providers: [
    imageModerationProvider,
    ImageChecksService,
    ModerationSettingsService,
    BannedTermsService,
    MarketPriceService,
    ModerationRepository,
    ListingSignalsService,
  ],
  exports: [
    IMAGE_MODERATION_PROVIDER,
    ImageChecksService,
    ModerationSettingsService,
    BannedTermsService,
    MarketPriceService,
    ModerationRepository,
    ListingSignalsService,
  ],
})
export class ModerationCoreModule {}

import { Module } from '@nestjs/common';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import { OfferViewsService } from './offer-views.service.js';
import { OffersRepository } from './offers.repository.js';

/**
 * The parts of bargaining (Step 15) that chat needs as well: the repository, the marketplace
 * settings and the per-member views (live offer cards). Kept apart from OffersModule, which
 * imports ChatModule, so the two never import each other.
 */
@Module({
  providers: [OffersRepository, MarketplaceSettingsService, OfferViewsService],
  exports: [OffersRepository, MarketplaceSettingsService, OfferViewsService],
})
export class OffersCoreModule {}

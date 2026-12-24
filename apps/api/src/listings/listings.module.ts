import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module.js';
import { MediaModule } from '../media/media.module.js';
import { ModerationCoreModule } from '../moderation/moderation-core.module.js';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import { ListingsCache } from './listings.cache.js';
import { ListingsController, MyListingsController } from './listings.controller.js';
import { ListingsRepository } from './listings.repository.js';
import { ListingsService } from './listings.service.js';

@Module({
  // ModerationCoreModule: the new-account limits on publishing (Step 19).
  // OffersCoreModule: the marketplace settings (listing timings, Step 20).
  imports: [CategoriesModule, MediaModule, ModerationCoreModule, OffersCoreModule],
  controllers: [ListingsController, MyListingsController],
  providers: [ListingsRepository, ListingsCache, ListingsService],
  exports: [ListingsService, ListingsCache],
})
export class ListingsModule {}

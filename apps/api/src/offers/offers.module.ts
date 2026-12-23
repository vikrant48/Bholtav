import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { MarketplaceSettingsController, OffersController } from './offers.controller.js';
import { OffersCoreModule } from './offers-core.module.js';
import { OffersService } from './offers.service.js';

/**
 * Offers / bargaining (Step 15): negotiations, offer cards in the chat, reservations. The expiry
 * of offers and reservations is the worker's job (apps/worker/src/offers).
 */
@Module({
  imports: [OffersCoreModule, ChatModule, ListingsModule],
  controllers: [MarketplaceSettingsController, OffersController],
  providers: [OffersService],
})
export class OffersModule {}

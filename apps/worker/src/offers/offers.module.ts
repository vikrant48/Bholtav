import { Module } from '@nestjs/common';
import { ChatEmitterModule } from '../chat/chat-emitter.module.js';
import { ListingCache } from '../listings/listing-cache.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrderLifecycleService } from '../orders/order-lifecycle.service.js';
import { OrdersRepository } from '../orders/orders.repository.js';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import { OfferExpiryService } from './offer-expiry.service.js';
import { OfferListingEventsService } from './offer-listing-events.service.js';
import { OfferNotifier } from './offer-notifier.service.js';
import { OffersProcessor } from './offers.processor.js';
import { OffersRepository } from './offers.repository.js';

/**
 * Bargaining jobs (Step 15): offer and reservation expiry every minute, closing the negotiations of
 * sold / deleted / expired listings, and the `offer.*` outbox events (notification center rows and
 * push, Step 16). Live updates
 * go through the chat emitter (`chat:message`, `offer:updated`).
 */
@Module({
  imports: [ChatEmitterModule, NotificationsModule],
  providers: [
    OffersRepository,
    MarketplaceSettingsService,
    OfferNotifier,
    OfferExpiryService,
    OfferListingEventsService,
    OffersProcessor,
    ListingCache,
    // Step 17: shared with the orders module (reservation expiry and listing events end orders).
    OrdersRepository,
    OrderLifecycleService,
  ],
  exports: [
    OffersRepository,
    MarketplaceSettingsService,
    OfferNotifier,
    OrdersRepository,
    OrderLifecycleService,
  ],
})
export class OffersModule {}

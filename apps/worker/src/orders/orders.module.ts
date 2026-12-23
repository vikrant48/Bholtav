import { Module } from '@nestjs/common';
import { ListingCache } from '../listings/listing-cache.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OffersModule } from '../offers/offers.module.js';
import { OrderTimersService } from './order-timers.service.js';
import { OrdersProcessor } from './orders.processor.js';
import { paymentGatewayProvider } from './payment-gateway.provider.js';

/**
 * Orders + payments jobs (Step 17): the `order-timers` job every minute (payment and meetup
 * deadlines, meetup auto-complete, escrow auto-release, hand-over refund) and the `order.*` outbox
 * events (notification center rows + push). The shared order changes (`OrderLifecycleService`) and
 * the order rows (`OrdersRepository`) live in the offers module, which also uses them for the
 * reservation expiry and listing events. Razorpay calls go through `@bholtav/payments`.
 */
@Module({
  imports: [OffersModule, NotificationsModule],
  providers: [paymentGatewayProvider, OrderTimersService, OrdersProcessor, ListingCache],
})
export class OrdersModule {}

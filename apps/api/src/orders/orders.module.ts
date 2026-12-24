import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { ModerationCoreModule } from '../moderation/moderation-core.module.js';
import { OffersCoreModule } from '../offers/offers-core.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ReviewsModule } from '../reviews/reviews.module.js';
import { CheckoutController, RazorpayWebhookController } from './checkout.controller.js';
import { CheckoutTokens } from './checkout-tokens.js';
import { OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import {
  AdminSupportTicketsController,
  PayoutAccountsController,
} from './payout-accounts.controller.js';
import { PayoutAccountsService } from './payout-accounts.service.js';
import { RazorpayWebhookService } from './razorpay-webhook.service.js';
import { SupportTicketsService } from './support-tickets.service.js';

/**
 * Orders + payments (Step 17): orders (meet in person, Secure Pay escrow via Razorpay Route), the
 * public checkout endpoints, Razorpay webhooks, sellers' payout accounts (KYC) and support tickets
 * (disputes). The order timers (payment deadline, auto-complete, escrow release, hand-over refund)
 * are the worker's (apps/worker).
 */
@Module({
  // ReviewsModule: the order view's `review` part and `review` action (Step 18).
  // ModerationCoreModule: blocks (Step 19).
  imports: [
    OffersCoreModule,
    ChatModule,
    ListingsModule,
    PaymentsModule,
    ReviewsModule,
    ModerationCoreModule,
  ],
  controllers: [
    OrdersController,
    CheckoutController,
    RazorpayWebhookController,
    PayoutAccountsController,
    AdminSupportTicketsController,
  ],
  providers: [
    OrdersRepository,
    OrderLifecycle,
    OrderPaymentsService,
    CheckoutTokens,
    OrdersService,
    RazorpayWebhookService,
    PayoutAccountsService,
    SupportTicketsService,
  ],
})
export class OrdersModule {}

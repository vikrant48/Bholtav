import { Module } from '@nestjs/common';
import { ChatEmitterModule } from '../chat/chat-emitter.module.js';
import { ENV, type Env } from '../config/env.js';
import { ChatPushService } from './chat-push.service.js';
import { ExpoPushClient, PUSH_TRANSPORT } from './expo-push.client.js';
import { NotificationDispatcher } from './notification-dispatcher.service.js';
import { NotificationsProcessor } from './notifications.processor.js';
import { NotificationsRepository } from './notifications.repository.js';
import { OfferPushService } from './offer-push.service.js';
import { OrderPushService } from './order-push.service.js';
import { PayoutNoticesService } from './payout-notices.service.js';
import { PresenceReader, PushRateLimiter } from './push-limits.js';
import { PushService } from './push.service.js';

/**
 * Notifications (Step 16): notification center rows (`NotificationDispatcher`), Expo push
 * notifications through the `push-notifications` queue (settings, quiet hours, hourly cap,
 * receipts), batched chat pushes, the offer and order (Step 17) event notifications and the payout
 * account notices (Step 20). Used by
 * the chat, offers, orders and alerts jobs.
 */
@Module({
  imports: [ChatEmitterModule],
  providers: [
    NotificationsRepository,
    PushRateLimiter,
    PresenceReader,
    PushService,
    NotificationDispatcher,
    ChatPushService,
    OfferPushService,
    OrderPushService,
    PayoutNoticesService,
    NotificationsProcessor,
    {
      provide: PUSH_TRANSPORT,
      inject: [ENV],
      useFactory: (env: Env) => new ExpoPushClient({ accessToken: env.EXPO_ACCESS_TOKEN }),
    },
  ],
  exports: [
    NotificationDispatcher,
    ChatPushService,
    OfferPushService,
    OrderPushService,
    PayoutNoticesService,
  ],
})
export class NotificationsModule {}

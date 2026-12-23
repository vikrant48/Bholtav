import { Injectable } from '@nestjs/common';
import { type OrderEventPayload, OrderOutboxEvent, type OrderOutboxEventType } from '@bholtav/db';
import { NotificationDispatcher } from './notification-dispatcher.service.js';
import { NotificationsRepository } from './notifications.repository.js';
import { orderNotifications } from './order-notifications.js';

/**
 * `order.*` outbox events → notification center rows + pushes (Step 17). Idempotent: each row's
 * dedupe key is the outbox event ID, the recipient and the type, so a redelivered event never
 * notifies twice. Order pushes are never dropped by the hourly cap (`orders` channel).
 */
@Injectable()
export class OrderPushService {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  /** Returns how many notifications the event led to. */
  async handle(
    eventId: string,
    eventType: OrderOutboxEventType,
    payload: OrderEventPayload,
  ): Promise<number> {
    if (eventType === OrderOutboxEvent.PayoutAccountUpdated) return 0;
    const listing = await this.repository.orderListing(payload.listingId);
    if (listing === undefined) return 0;
    const backups =
      eventType === OrderOutboxEvent.Cancelled && listing.status === 'active'
        ? await this.repository.openNegotiationBuyers(payload.listingId, payload.buyerId)
        : [];
    const notices = orderNotifications(eventType, payload, listing, backups);
    const saved = await this.dispatcher.notify(
      notices.map((notice) => ({
        userId: notice.userId,
        content: notice.content,
        dedupeKey: `${eventId}:${notice.userId}:${notice.content.type}`,
      })),
    );
    return saved.length;
  }
}

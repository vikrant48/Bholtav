import { Injectable } from '@nestjs/common';
import { type OfferEventPayload, OfferOutboxEvent, type OfferOutboxEventType } from '@bholtav/db';
import { NotificationDispatcher } from './notification-dispatcher.service.js';
import { NotificationsRepository } from './notifications.repository.js';
import { offerNotifications } from './offer-notifications.js';

/**
 * `offer.*` outbox events → notification center rows + pushes (Step 16). Idempotent: each row's ID
 * is derived from the outbox event ID, the recipient and the type, so a redelivered event never
 * notifies twice.
 */
@Injectable()
export class OfferPushService {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  /** Returns how many notifications the event led to. */
  async handle(
    eventId: string,
    eventType: OfferOutboxEventType,
    payload: OfferEventPayload,
  ): Promise<number> {
    const context = await this.repository.offerEventContext({
      negotiationId: payload.negotiationId,
      offerId: payload.offerId,
      reservationId: payload.reservationId,
    });
    if (context === undefined) return 0;
    const backups =
      eventType === OfferOutboxEvent.ReservationEnded && context.listingStatus === 'active'
        ? await this.repository.openNegotiationBuyers(payload.listingId, payload.buyerId)
        : [];
    const notices = offerNotifications(eventType, payload, context, backups);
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

import { type OrderEventPayload, OrderOutboxEvent, type OrderOutboxEventType } from '@bholtav/db';
import type { NotificationContent, OrderNotificationEvent, OrderRole } from '@bholtav/validation';
import type { OpenNegotiationBuyer } from './notifications.repository.js';

/** One notification an order event leads to. */
export interface OrderNotice {
  readonly userId: string;
  readonly content: NotificationContent;
}

/** The `order.updated` event of each outbox event (none for a failed payment attempt). */
export const ORDER_NOTIFICATION_EVENT: Readonly<
  Partial<Record<OrderOutboxEventType, OrderNotificationEvent>>
> = {
  [OrderOutboxEvent.Created]: 'created',
  [OrderOutboxEvent.Paid]: 'paid',
  [OrderOutboxEvent.HandedOver]: 'handed_over',
  [OrderOutboxEvent.MarkedCompleted]: 'marked_completed',
  [OrderOutboxEvent.Completed]: 'completed',
  [OrderOutboxEvent.Disputed]: 'disputed',
  [OrderOutboxEvent.Refunded]: 'refunded',
  [OrderOutboxEvent.Cancelled]: 'cancelled',
};

/**
 * Who hears about an order change: the other member when a member acted; both members when the
 * system or support did (deadlines, auto-release, refunds, resolutions). A payment is announced to
 * the seller only (the buyer just paid). Refunds always go to both.
 */
export function orderRecipients(
  event: OrderNotificationEvent,
  by: OrderEventPayload['by'],
): OrderRole[] {
  if (event === 'paid') return ['seller'];
  if (event === 'refunded') return ['buyer', 'seller'];
  if (by === 'buyer') return ['seller'];
  if (by === 'seller') return ['buyer'];
  return ['buyer', 'seller'];
}

/**
 * The notifications of one order event (Step 17): `order.updated` for the recipients (their role,
 * the new status, what happened; never amounts or payment details), and, when a cancelled order
 * made the listing available again, `offer.listing_available` for every backup buyer.
 */
export function orderNotifications(
  eventType: OrderOutboxEventType,
  payload: OrderEventPayload,
  listing: { readonly title: string; readonly status: string },
  backups: readonly OpenNegotiationBuyer[] = [],
): OrderNotice[] {
  const event = ORDER_NOTIFICATION_EVENT[eventType];
  if (event === undefined) return [];
  const notices: OrderNotice[] = orderRecipients(event, payload.by).map((role) => ({
    userId: role === 'buyer' ? payload.buyerId : payload.sellerId,
    content: {
      type: 'order.updated',
      data: {
        orderId: payload.orderId,
        listingId: payload.listingId,
        listingTitle: listing.title,
        status: payload.status,
        event,
        role,
      },
    },
  }));
  if (event === 'cancelled' && listing.status === 'active') {
    for (const backup of backups) {
      if (backup.buyerId === payload.buyerId) continue;
      notices.push({
        userId: backup.buyerId,
        content: {
          type: 'offer.listing_available',
          data: {
            listingId: payload.listingId,
            listingTitle: listing.title,
            conversationId: backup.conversationId,
          },
        },
      });
    }
  }
  return notices;
}

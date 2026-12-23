import { randomUUID } from 'node:crypto';
import { type OrderEventPayload, OrderOutboxEvent } from '@bholtav/db';
import { orderNotifications } from './order-notifications.js';

const payload: OrderEventPayload = {
  orderId: randomUUID(),
  listingId: randomUUID(),
  buyerId: randomUUID(),
  sellerId: randomUUID(),
  status: 'paid',
  by: 'system',
};
const listing = { title: 'Teak table', status: 'sold' };

describe('orderNotifications', () => {
  it('tells the other member about a member action, both about a system change', () => {
    const handedOver = orderNotifications(
      OrderOutboxEvent.HandedOver,
      { ...payload, by: 'seller' },
      listing,
    );
    expect(handedOver).toEqual([
      {
        userId: payload.buyerId,
        content: {
          type: 'order.updated',
          data: {
            orderId: payload.orderId,
            listingId: payload.listingId,
            listingTitle: 'Teak table',
            status: 'paid',
            event: 'handed_over',
            role: 'buyer',
          },
        },
      },
    ]);
    const released = orderNotifications(
      OrderOutboxEvent.Completed,
      { ...payload, status: 'completed' },
      listing,
    );
    expect(released.map((notice) => notice.userId)).toEqual([payload.buyerId, payload.sellerId]);
    // The buyer just paid: only the seller hears about it. A failed attempt notifies nobody.
    expect(orderNotifications(OrderOutboxEvent.Paid, payload, listing)).toHaveLength(1);
    expect(orderNotifications(OrderOutboxEvent.PaymentFailed, payload, listing)).toEqual([]);
  });

  it('tells backup buyers when a cancelled order made the listing available', () => {
    const backup = { buyerId: randomUUID(), conversationId: randomUUID() };
    const notices = orderNotifications(
      OrderOutboxEvent.Cancelled,
      { ...payload, status: 'cancelled' },
      { title: 'Teak table', status: 'active' },
      [backup, { buyerId: payload.buyerId, conversationId: randomUUID() }],
    );
    expect(notices.map((notice) => notice.content.type)).toEqual([
      'order.updated',
      'order.updated',
      'offer.listing_available',
    ]);
    expect(notices[2]?.userId).toBe(backup.buyerId);
  });
});

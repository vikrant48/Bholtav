import { describe, expect, it } from 'vitest';
import { notificationMessage, renderPush, resolveLanguage, translate } from './notifications.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const offer = {
  negotiationId: ID,
  conversationId: ID,
  listingId: ID,
  listingTitle: 'iPhone 13',
} as const;

describe('notification texts', () => {
  it('shows the buyer range to the seller and the counter price to the buyer', () => {
    expect(
      notificationMessage(
        {
          type: 'offer.received',
          data: { ...offer, role: 'seller', minPaise: 3_000_000, maxPaise: 3_500_000 },
        },
        'en',
      ),
    ).toEqual({
      key: 'alerts.offer.received_range',
      params: { title: 'iPhone 13', min: '₹30,000', max: '₹35,000' },
    });
    expect(
      notificationMessage(
        { type: 'offer.countered', data: { ...offer, role: 'buyer', pricePaise: 3_400_000 } },
        'en',
      ).key,
    ).toBe('alerts.offer.countered_by_seller_price');
  });

  it('renders pushes on the server in the recipient language', () => {
    expect(
      renderPush('hi-IN', { type: 'offer.declined', data: { ...offer, role: 'buyer' } }),
    ).toEqual({
      title: 'ऑफ़र मंज़ूर नहीं हुआ',
      body: 'iPhone 13 पर आपका ऑफ़र मंज़ूर नहीं हुआ',
    });
    expect(
      renderPush('en', {
        type: 'chat.message',
        senderName: 'Priya',
        count: 3,
        preview: { kind: 'text', text: 'Hi' },
      }),
    ).toEqual({ title: 'Priya', body: '3 new messages' });
    expect(
      renderPush('xx', {
        type: 'chat.message',
        senderName: 'Priya',
        count: 1,
        preview: { kind: 'image' },
      }).body,
    ).toBe('Photo');
  });

  it('renders order pushes per event and recipient role', () => {
    const data = {
      orderId: ID,
      listingId: ID,
      listingTitle: 'iPhone 13',
      status: 'paid',
      event: 'paid',
      role: 'seller',
    } as const;
    expect(renderPush('en', { type: 'order.updated', data })).toEqual({
      title: 'Payment received',
      body: 'The buyer paid for iPhone 13. Hand it over and mark it as handed over.',
    });
    expect(
      notificationMessage({ type: 'order.updated', data: { ...data, role: 'buyer' } }, 'en').key,
    ).toBe('alerts.order.paid.buyer');
  });

  it('renders review pushes, also for a deleted reviewer', () => {
    const data = { orderId: ID, listingTitle: 'iPhone 13', reviewerName: 'Priya', rating: 5 };
    expect(renderPush('en', { type: 'review.received', data })).toEqual({
      title: 'New review',
      body: 'Priya rated you 5/5 for iPhone 13',
    });
    expect(
      notificationMessage({ type: 'review.received', data: { ...data, reviewerName: null } }, 'en')
        .key,
    ).toBe('alerts.review.received_generic');
    expect(
      renderPush('en', {
        type: 'review.requested',
        data: { orderId: ID, listingTitle: 'iPhone 13', otherUserName: 'Ravi' },
      }).body,
    ).toBe('How was your deal for iPhone 13? Rate Ravi.');
  });

  it('falls back to English for unknown languages', () => {
    expect(resolveLanguage(null)).toBe('en');
    expect(resolveLanguage('hi')).toBe('hi');
    expect(translate('fr', 'push.offer.expired.title')).toBe('Offer expired');
  });
});

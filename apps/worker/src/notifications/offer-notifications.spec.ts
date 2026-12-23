import { randomUUID } from 'node:crypto';
import { type OfferEventPayload, OfferOutboxEvent } from '@bholtav/db';
import type { OfferEventContext } from './notifications.repository.js';
import { offerNotifications } from './offer-notifications.js';

const buyerId = randomUUID();
const sellerId = randomUUID();
const backupId = randomUUID();

function payload(overrides: Partial<OfferEventPayload> = {}): OfferEventPayload {
  return {
    negotiationId: randomUUID(),
    listingId: randomUUID(),
    buyerId,
    sellerId,
    status: 'awaiting_seller',
    ...overrides,
  };
}

function context(overrides: Partial<OfferEventContext> = {}): OfferEventContext {
  return {
    conversationId: randomUUID(),
    listingTitle: 'Royal Enfield Classic',
    listingStatus: 'active',
    negotiationStatus: 'awaiting_seller',
    offer: {
      kind: 'buyer_range',
      minPaise: 10_000_000,
      maxPaise: 12_000_000,
      pricePaise: null,
      acceptedPricePaise: null,
    },
    reservation: null,
    ...overrides,
  };
}

function recipients(notices: ReturnType<typeof offerNotifications>) {
  return notices.map((notice) => [notice.userId, notice.content.type]);
}

describe('offerNotifications', () => {
  it('tells the seller about a new offer with the buyer range', () => {
    const notices = offerNotifications(
      OfferOutboxEvent.NegotiationStarted,
      payload({ by: 'buyer' }),
      context(),
    );
    expect(recipients(notices)).toEqual([[sellerId, 'offer.received']]);
    expect(notices[0]?.content.data).toMatchObject({
      role: 'seller',
      minPaise: 10_000_000,
      maxPaise: 12_000_000,
    });
  });

  it('sends nothing for an auto-declined first offer', () => {
    expect(
      offerNotifications(
        OfferOutboxEvent.NegotiationStarted,
        payload({ status: 'declined', declineReason: 'below_minimum', by: 'buyer' }),
        context(),
      ),
    ).toEqual([]);
  });

  it('sends a seller counter to the buyer without the buyer range', () => {
    const notices = offerNotifications(
      OfferOutboxEvent.OfferCountered,
      payload({ status: 'awaiting_buyer', by: 'seller' }),
      context({
        offer: {
          kind: 'seller_counter',
          minPaise: null,
          maxPaise: null,
          pricePaise: 11_500_000,
          acceptedPricePaise: null,
        },
      }),
    );
    expect(recipients(notices)).toEqual([[buyerId, 'offer.countered']]);
    expect(notices[0]?.content.data).not.toHaveProperty('minPaise');
    expect(notices[0]?.content.data).not.toHaveProperty('maxPaise');
    expect(notices[0]?.content.data).toMatchObject({ role: 'buyer', pricePaise: 11_500_000 });
  });

  it('derives the actor from the offer when an older event has no `by`', () => {
    const notices = offerNotifications(
      OfferOutboxEvent.OfferAccepted,
      payload({ status: 'accepted', agreedPricePaise: 11_000_000 }),
      context(),
    );
    // A buyer range was accepted: by the seller, so the buyer is told.
    expect(recipients(notices)).toEqual([[buyerId, 'offer.accepted']]);
  });

  it('maps closed negotiations: declined by seller, auto-declined, withdrawn, expired', () => {
    const declined = offerNotifications(
      OfferOutboxEvent.NegotiationClosed,
      payload({ status: 'declined', declineReason: 'by_seller', by: 'seller' }),
      context(),
    );
    expect(recipients(declined)).toEqual([[buyerId, 'offer.declined']]);

    const automatic = offerNotifications(
      OfferOutboxEvent.NegotiationClosed,
      payload({ status: 'declined', declineReason: 'below_minimum', by: 'system' }),
      context(),
    );
    expect(automatic).toEqual([]);

    const withdrawn = offerNotifications(
      OfferOutboxEvent.NegotiationClosed,
      payload({ status: 'withdrawn', by: 'buyer' }),
      context(),
    );
    expect(recipients(withdrawn)).toEqual([[sellerId, 'offer.withdrawn']]);

    const expired = offerNotifications(
      OfferOutboxEvent.NegotiationClosed,
      payload({ status: 'expired', by: 'system' }),
      context(),
    );
    expect(recipients(expired)).toEqual([
      [buyerId, 'offer.expired'],
      [sellerId, 'offer.expired'],
    ]);
  });

  it('tells the reserved buyer and the backup buyers when a reservation expires', () => {
    const backupConversation = randomUUID();
    const notices = offerNotifications(
      OfferOutboxEvent.ReservationEnded,
      payload({ status: 'accepted', by: 'system', reservationStatus: 'expired' }),
      context({ reservation: { status: 'expired', cancelledBy: null } }),
      [{ buyerId: backupId, conversationId: backupConversation }],
    );
    expect(recipients(notices)).toEqual([
      [buyerId, 'offer.reservation_ended'],
      [backupId, 'offer.listing_available'],
    ]);
    expect(notices[1]?.content.data).toMatchObject({ conversationId: backupConversation });
  });

  it('does not tell a buyer about the reservation they cancelled themselves', () => {
    const notices = offerNotifications(
      OfferOutboxEvent.ReservationEnded,
      payload({ status: 'accepted', by: 'buyer', reservationStatus: 'cancelled' }),
      context({ reservation: { status: 'cancelled', cancelledBy: 'buyer' } }),
    );
    expect(notices).toEqual([]);
  });
});

import type { Negotiation, Offer, Reservation } from '@bholtav/db';
import { chatOfferSchema, negotiationSchema } from '@bholtav/validation';
import {
  allowedActionsFor,
  isBackup,
  negotiationRole,
  type OfferViewContext,
  toChatOffer,
  toNegotiationView,
} from './offers.view.js';

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const OTHER_BUYER = '0193f1a2-0000-7000-8000-000000000b02';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const STRANGER = '0193f1a2-0000-7000-8000-000000000b99';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CONVERSATION = '0193f1a2-0000-7000-8000-0000000000c1';
const NEGOTIATION = '0193f1a2-0000-7000-8000-0000000000f0';
const OFFER = '0193f1a2-0000-7000-8000-0000000000f1';
const COUNTER = '0193f1a2-0000-7000-8000-0000000000f2';
const RESERVATION = '0193f1a2-0000-7000-8000-0000000000e9';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const LATER = new Date('2026-12-24T09:00:00.000Z');
const EARLIER = new Date('2026-12-23T09:00:00.000Z');

function negotiation(overrides: Partial<Negotiation> = {}): Negotiation {
  return {
    id: NEGOTIATION,
    listingId: LISTING,
    buyerId: BUYER,
    sellerId: SELLER,
    conversationId: CONVERSATION,
    status: 'awaiting_seller',
    declineReason: null,
    proposals: 1,
    agreedPricePaise: null,
    currentOfferId: OFFER,
    expiresAt: LATER,
    createdAt: EARLIER,
    updatedAt: EARLIER,
    closedAt: null,
    ...overrides,
  };
}

function range(overrides: Partial<Offer> = {}): Offer {
  return {
    id: OFFER,
    negotiationId: NEGOTIATION,
    round: 1,
    kind: 'buyer_range',
    minPaise: 900_000,
    maxPaise: 1_000_000,
    pricePaise: null,
    message: 'Can pick up today',
    status: 'pending',
    acceptedPricePaise: null,
    createdAt: EARLIER,
    expiresAt: LATER,
    respondedAt: null,
    ...overrides,
  };
}

const active: OfferViewContext = {
  listingStatus: 'active',
  reservedBuyerId: null,
  maxProposals: 3,
  now: NOW,
};
const reservedForOther: OfferViewContext = {
  ...active,
  listingStatus: 'reserved',
  reservedBuyerId: OTHER_BUYER,
};

describe('negotiationRole', () => {
  it('knows the buyer and the seller, and nobody else', () => {
    expect(negotiationRole(negotiation(), BUYER)).toBe('buyer');
    expect(negotiationRole(negotiation(), SELLER)).toBe('seller');
    expect(negotiationRole(negotiation(), STRANGER)).toBeUndefined();
  });
});

describe('allowedActionsFor', () => {
  it('awaiting the seller: seller accept / counter / decline, buyer withdraw', () => {
    expect(allowedActionsFor(negotiation(), 'seller', active)).toEqual([
      'accept',
      'counter',
      'decline',
    ]);
    expect(allowedActionsFor(negotiation(), 'buyer', active)).toEqual(['withdraw']);
  });

  it('awaiting the buyer: buyer accept / counter / withdraw while proposals remain', () => {
    const waiting = negotiation({ status: 'awaiting_buyer', proposals: 2 });
    expect(allowedActionsFor(waiting, 'buyer', active)).toEqual(['accept', 'counter', 'withdraw']);
    expect(allowedActionsFor(waiting, 'seller', active)).toEqual([]);
    const last = negotiation({ status: 'awaiting_buyer', proposals: 3 });
    expect(allowedActionsFor(last, 'buyer', active)).toEqual(['accept', 'withdraw']);
  });

  it('a backup offer cannot be accepted while the listing is reserved', () => {
    expect(allowedActionsFor(negotiation(), 'seller', reservedForOther)).toEqual([
      'counter',
      'decline',
    ]);
  });

  it('nothing once the deadline has passed (even before the expiry job) or once closed', () => {
    expect(allowedActionsFor(negotiation({ expiresAt: NOW }), 'seller', active)).toEqual([]);
    expect(allowedActionsFor(negotiation({ expiresAt: NOW }), 'buyer', active)).toEqual([]);
    const closed = negotiation({ status: 'withdrawn', expiresAt: null, closedAt: NOW });
    expect(allowedActionsFor(closed, 'buyer', active)).toEqual([]);
  });
});

describe('isBackup', () => {
  it('is an open negotiation of another buyer on a reserved listing', () => {
    expect(isBackup(negotiation(), reservedForOther)).toBe(true);
    expect(isBackup(negotiation(), { listingStatus: 'reserved', reservedBuyerId: BUYER })).toBe(
      false,
    );
    expect(isBackup(negotiation(), active)).toBe(false);
    expect(isBackup(negotiation({ status: 'expired' }), reservedForOther)).toBe(false);
  });
});

describe('toNegotiationView', () => {
  const autoDeclined = negotiation({
    status: 'declined',
    declineReason: 'below_minimum',
    expiresAt: null,
    closedAt: NOW,
  });
  const declinedOffer = range({ status: 'declined', respondedAt: NOW });

  it('never tells the buyer that a decline was automatic', () => {
    const buyerView = toNegotiationView(autoDeclined, [declinedOffer], undefined, 'buyer', active);
    expect(buyerView).toMatchObject({
      role: 'buyer',
      status: 'declined',
      closedReason: 'declined',
      declinedAutomatically: false,
      allowedActions: [],
    });
    const byHand = toNegotiationView(
      negotiation({
        status: 'declined',
        declineReason: 'by_seller',
        expiresAt: null,
        closedAt: NOW,
      }),
      [declinedOffer],
      undefined,
      'buyer',
      active,
    );
    // The two declines look exactly the same to the buyer.
    expect({ ...buyerView, closedAt: null }).toEqual({ ...byHand, closedAt: null });
    expect(JSON.stringify(buyerView)).not.toMatch(/below|minimum|minPrice|hidden/i);
  });

  it('tells the seller', () => {
    const sellerView = toNegotiationView(
      autoDeclined,
      [declinedOffer],
      undefined,
      'seller',
      active,
    );
    expect(sellerView).toMatchObject({ closedReason: 'declined', declinedAutomatically: true });
  });

  it('shows the listing fate as the closed reason', () => {
    const sold = negotiation({
      status: 'declined',
      declineReason: 'listing_sold',
      expiresAt: null,
      closedAt: NOW,
    });
    expect(toNegotiationView(sold, [], undefined, 'buyer', active).closedReason).toBe(
      'listing_sold',
    );
  });

  it('renders offers, the reservation and matches the shared schema', () => {
    const accepted = negotiation({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      currentOfferId: COUNTER,
      expiresAt: null,
      closedAt: NOW,
      proposals: 1,
    });
    const offers = [
      range({ status: 'countered', respondedAt: NOW }),
      range({
        id: COUNTER,
        kind: 'seller_counter',
        minPaise: null,
        maxPaise: null,
        pricePaise: 1_100_000,
        message: null,
        status: 'accepted',
        acceptedPricePaise: 1_100_000,
        respondedAt: NOW,
      }),
    ];
    const reservation: Reservation = {
      id: RESERVATION,
      listingId: LISTING,
      buyerId: BUYER,
      negotiationId: NEGOTIATION,
      source: 'offer',
      pricePaise: 1_100_000,
      status: 'active',
      cancelledBy: null,
      createdAt: NOW,
      expiresAt: LATER,
      endedAt: null,
    };
    const view = toNegotiationView(accepted, offers, reservation, 'buyer', {
      ...active,
      listingStatus: 'reserved',
      reservedBuyerId: BUYER,
    });
    expect(view).toMatchObject({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      isBackup: false,
      maxProposals: 3,
      reservation: {
        id: RESERVATION,
        status: 'active',
        expiresAt: LATER.toISOString(),
        endedAt: null,
      },
    });
    expect(view.offers.map((offer) => offer.status)).toEqual(['countered', 'accepted']);
    expect(negotiationSchema.parse(view)).toEqual(view);
  });
});

describe('toChatOffer', () => {
  it('gives actions only on the pending current offer, per viewer', () => {
    const open = negotiation();
    const seller = toChatOffer(range(), open, 'seller', active);
    expect(seller).toMatchObject({
      status: 'pending',
      negotiationStatus: 'awaiting_seller',
      expiresAt: LATER.toISOString(),
      allowedActions: ['accept', 'counter', 'decline'],
      maxRounds: 3,
    });
    expect(toChatOffer(range(), open, 'buyer', active).allowedActions).toEqual(['withdraw']);
    const old = toChatOffer(
      range({ id: COUNTER, status: 'countered', respondedAt: NOW }),
      open,
      'seller',
      active,
    );
    expect(old).toMatchObject({ allowedActions: [], expiresAt: null });
    expect(chatOfferSchema.parse(seller)).toEqual(seller);
  });

  it('marks backup offers, and only the seller sees an automatic decline', () => {
    expect(toChatOffer(range(), negotiation(), 'buyer', reservedForOther).isBackup).toBe(true);
    const autoDeclined = negotiation({
      status: 'declined',
      declineReason: 'below_minimum',
      expiresAt: null,
      closedAt: NOW,
    });
    const offer = range({ status: 'declined', respondedAt: NOW });
    expect(toChatOffer(offer, autoDeclined, 'buyer', active)).toMatchObject({
      status: 'declined',
      declinedAutomatically: false,
    });
    expect(toChatOffer(offer, autoDeclined, 'seller', active).declinedAutomatically).toBe(true);
  });
});

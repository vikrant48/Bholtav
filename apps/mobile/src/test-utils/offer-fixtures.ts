// Test helpers only: marketplace settings, negotiations, offer cards and offer states.
import type { ChatMessage, ChatOffer, MarketplaceSettings } from '@bholtav/api-client';
import type { ListingOfferState, NegotiationView, OfferView } from '@bholtav/validation';
import { uuid } from './sell-fixtures';

export const SETTINGS: MarketplaceSettings = {
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
};

export const NEGOTIATION_ID = uuid(1500);
export const FIRST_OFFER_ID = uuid(1501);
export const COUNTER_OFFER_ID = uuid(1502);
export const RESERVATION_ID = uuid(1503);

/** A deadline far in the future (cards stay pending whatever the test clock says). */
export const FAR_FUTURE = '2099-01-01T00:00:00.000Z';

/** The buyer's first range: ₹28,000 – ₹32,000, pending. */
export function chatOffer(overrides: Partial<ChatOffer> = {}): ChatOffer {
  return {
    negotiationId: NEGOTIATION_ID,
    offerId: FIRST_OFFER_ID,
    round: 1,
    maxRounds: 3,
    kind: 'buyer_range',
    minPaise: 2_800_000,
    maxPaise: 3_200_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    declinedAutomatically: false,
    negotiationStatus: 'awaiting_seller',
    expiresAt: FAR_FUTURE,
    isBackup: false,
    allowedActions: [],
    ...overrides,
  };
}

/** The seller's counter: ₹33,000, pending. */
export function counterOffer(overrides: Partial<ChatOffer> = {}): ChatOffer {
  return chatOffer({
    offerId: COUNTER_OFFER_ID,
    kind: 'seller_counter',
    minPaise: null,
    maxPaise: null,
    pricePaise: 3_300_000,
    negotiationStatus: 'awaiting_buyer',
    ...overrides,
  });
}

/** An offer card message; `n` orders it among the text messages of chat-fixtures. */
export function offerMessage(
  n: number,
  conversationId: string,
  offer: ChatOffer,
  senderId: string,
): ChatMessage {
  return {
    id: uuid(1000 + n),
    conversationId,
    senderId,
    type: 'offer',
    text: null,
    image: null,
    offer,
    system: null,
    createdAt: new Date(Date.parse('2026-12-20T09:00:00.000Z') + n * 60_000).toISOString(),
  };
}

export function offerView(overrides: Partial<OfferView> = {}): OfferView {
  return {
    id: FIRST_OFFER_ID,
    round: 1,
    kind: 'buyer_range',
    minPaise: 2_800_000,
    maxPaise: 3_200_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    createdAt: '2026-12-20T09:05:00.000Z',
    expiresAt: FAR_FUTURE,
    respondedAt: null,
    ...overrides,
  };
}

export function negotiation(
  conversationId: string,
  listingId: string,
  overrides: Partial<NegotiationView> = {},
): NegotiationView {
  return {
    id: NEGOTIATION_ID,
    listingId,
    conversationId,
    role: 'seller',
    status: 'awaiting_seller',
    closedReason: null,
    declinedAutomatically: false,
    proposals: 1,
    maxProposals: 3,
    isBackup: false,
    agreedPricePaise: null,
    expiresAt: FAR_FUTURE,
    createdAt: '2026-12-20T09:05:00.000Z',
    updatedAt: '2026-12-20T09:05:00.000Z',
    closedAt: null,
    offers: [offerView()],
    allowedActions: [],
    reservation: null,
    ...overrides,
  };
}

/** Offer state of a listing the viewer can make an offer on (asking ₹35,000). */
export function offerState(overrides: Partial<ListingOfferState> = {}): ListingOfferState {
  return {
    canStart: true,
    reason: null,
    retryAt: null,
    minOfferPaise: 1_400_000,
    askingPaise: 3_500_000,
    minOfferPercent: 40,
    maxProposals: 3,
    openNegotiation: null,
    reservedForYou: false,
    reservationExpiresAt: null,
    isReserved: false,
    ...overrides,
  };
}

// Test helper: offer / negotiation fixtures (Step 15). Amounts in paise; asking price ₹35,000.
import type {
  ChatMessage,
  ChatOffer,
  ListingOfferState,
  MarketplaceSettings,
  NegotiationView,
  OfferView,
} from '@bholtav/validation';
import { CONVERSATION_ID, makeChatMessage, ME } from './chat';
import { PUBLIC_LISTING_ID } from './search';

export const NEGOTIATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000e001';
export const OFFER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000f001';
export const COUNTER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000f002';
export const RESERVATION_ID = '0193b3a0-7c1e-7d2a-9f00-00000000d001';
export const ASKING_PAISE = 3_500_000;

export function makeSettings(overrides: Partial<MarketplaceSettings> = {}): MarketplaceSettings {
  return {
    minOfferPercent: 40,
    maxBuyerProposals: 3,
    offerExpiryHours: 24,
    reservationHours: 24,
    negotiationCooldownHours: 6,
    maxNegotiationsPerWindow: 2,
    negotiationWindowDays: 7,
    ...overrides,
  };
}

export function makeOfferView(overrides: Partial<OfferView> = {}): OfferView {
  return {
    id: OFFER_ID,
    round: 1,
    kind: 'buyer_range',
    minPaise: 3_000_000,
    maxPaise: 3_200_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    createdAt: '2026-12-22T10:02:00.000Z',
    expiresAt: '2099-12-23T10:02:00.000Z',
    respondedAt: null,
    ...overrides,
  };
}

export function makeNegotiation(overrides: Partial<NegotiationView> = {}): NegotiationView {
  return {
    id: NEGOTIATION_ID,
    listingId: PUBLIC_LISTING_ID,
    conversationId: CONVERSATION_ID,
    role: 'buyer',
    status: 'awaiting_seller',
    closedReason: null,
    declinedAutomatically: false,
    proposals: 1,
    maxProposals: 3,
    isBackup: false,
    agreedPricePaise: null,
    expiresAt: '2099-12-23T10:02:00.000Z',
    createdAt: '2026-12-22T10:02:00.000Z',
    updatedAt: '2026-12-22T10:02:00.000Z',
    closedAt: null,
    offers: [makeOfferView()],
    allowedActions: ['withdraw'],
    reservation: null,
    ...overrides,
  };
}

export function makeChatOffer(overrides: Partial<ChatOffer> = {}): ChatOffer {
  return {
    negotiationId: NEGOTIATION_ID,
    offerId: OFFER_ID,
    round: 1,
    maxRounds: 3,
    kind: 'buyer_range',
    minPaise: 3_000_000,
    maxPaise: 3_200_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    declinedAutomatically: false,
    negotiationStatus: 'awaiting_seller',
    expiresAt: '2099-12-23T10:02:00.000Z',
    isBackup: false,
    allowedActions: ['withdraw'],
    ...overrides,
  };
}

/** An offer card message (by default the buyer's, i.e. mine, first range). */
export function makeOfferMessage(
  offer: Partial<ChatOffer> = {},
  message: Partial<ChatMessage> = {},
): ChatMessage {
  return makeChatMessage({
    senderId: ME,
    type: 'offer',
    text: null,
    offer: makeChatOffer(offer),
    createdAt: '2026-12-22T10:02:00.000Z',
    ...message,
  });
}

export function makeOfferState(overrides: Partial<ListingOfferState> = {}): ListingOfferState {
  return {
    canStart: true,
    reason: null,
    retryAt: null,
    minOfferPaise: 1_400_000,
    askingPaise: ASKING_PAISE,
    minOfferPercent: 40,
    maxProposals: 3,
    openNegotiation: null,
    reservedForYou: false,
    reservationExpiresAt: null,
    isReserved: false,
    ...overrides,
  };
}

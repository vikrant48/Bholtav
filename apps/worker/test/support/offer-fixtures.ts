import { randomUUID } from 'node:crypto';
import type { Negotiation, Offer, Reservation } from '@bholtav/db';
import type { MarketplaceSettings } from '@bholtav/validation';

/** In-memory rows for the offers unit specs (the e2e test uses the database). */

export const SETTINGS: MarketplaceSettings = {
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
};

export const NOW = new Date('2026-12-23T10:00:00.000Z');
const HOUR = 3_600_000;

export function negotiationRow(values: Partial<Negotiation> = {}): Negotiation {
  return {
    id: randomUUID(),
    listingId: randomUUID(),
    buyerId: randomUUID(),
    sellerId: randomUUID(),
    conversationId: randomUUID(),
    status: 'awaiting_seller',
    declineReason: null,
    proposals: 1,
    agreedPricePaise: null,
    currentOfferId: randomUUID(),
    expiresAt: new Date(NOW.getTime() + 2 * HOUR),
    createdAt: new Date(NOW.getTime() - 22 * HOUR),
    updatedAt: new Date(NOW.getTime() - 22 * HOUR),
    closedAt: null,
    ...values,
  };
}

export function offerRow(negotiation: Negotiation, values: Partial<Offer> = {}): Offer {
  return {
    id: negotiation.currentOfferId ?? randomUUID(),
    negotiationId: negotiation.id,
    round: 1,
    kind: 'buyer_range',
    minPaise: 900_000,
    maxPaise: 1_200_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    createdAt: negotiation.createdAt,
    expiresAt: negotiation.expiresAt ?? NOW,
    respondedAt: null,
    ...values,
  };
}

export function reservationRow(
  negotiation: Negotiation,
  values: Partial<Reservation> = {},
): Reservation {
  return {
    id: randomUUID(),
    listingId: negotiation.listingId,
    buyerId: negotiation.buyerId,
    negotiationId: negotiation.id,
    source: 'offer',
    pricePaise: 1_100_000,
    status: 'active',
    cancelledBy: null,
    createdAt: new Date(NOW.getTime() - 25 * HOUR),
    expiresAt: new Date(NOW.getTime() - HOUR),
    endedAt: null,
    ...values,
  };
}

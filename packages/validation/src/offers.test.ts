import { describe, expect, it } from 'vitest';
import { MAX_OFFER_MESSAGE_LENGTH, OfferErrorCode } from './bargaining.js';
import { ValidationMessage } from './messages.js';
import {
  acceptNegotiationSchema,
  buyerCounterSchema,
  cancelReservationSchema,
  counterNegotiationSchema,
  listingOfferStateSchema,
  negotiationSchema,
  negotiationsQuerySchema,
  offerMessageDataSchema,
  sellerAcceptSchema,
  sellerCounterSchema,
  startNegotiationSchema,
} from './offers.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const AT = '2026-12-23T10:00:00.000Z';

function firstIssue(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues[0]?.message;
}

describe('startNegotiationSchema / buyerCounterSchema', () => {
  it('accepts a range with an optional trimmed note', () => {
    expect(startNegotiationSchema.parse({ minPaise: 600_000, maxPaise: 900_000 })).toEqual({
      minPaise: 600_000,
      maxPaise: 900_000,
    });
    expect(
      buyerCounterSchema.parse({ minPaise: 600_000, maxPaise: 600_000, message: '  Cash today ' }),
    ).toEqual({ minPaise: 600_000, maxPaise: 600_000, message: 'Cash today' });
  });

  it('refuses a minimum above the maximum, paise, unknown keys and long notes', () => {
    expect(
      firstIssue(startNegotiationSchema.safeParse({ minPaise: 900_000, maxPaise: 600_000 })),
    ).toBe(ValidationMessage.OfferRangeInvalid);
    expect(startNegotiationSchema.safeParse({ minPaise: 600_050, maxPaise: 900_000 }).success).toBe(
      false,
    );
    expect(
      startNegotiationSchema.safeParse({ minPaise: 600_000, maxPaise: 900_000, pricePaise: 1 })
        .success,
    ).toBe(false);
    expect(
      firstIssue(
        startNegotiationSchema.safeParse({
          minPaise: 600_000,
          maxPaise: 900_000,
          message: 'a'.repeat(MAX_OFFER_MESSAGE_LENGTH + 1),
        }),
      ),
    ).toBe(ValidationMessage.OfferMessageTooLong);
    expect(
      startNegotiationSchema.safeParse({ minPaise: 600_000, maxPaise: 900_000, message: '   ' })
        .success,
    ).toBe(false);
  });

  it('has no field for the hidden minimum', () => {
    expect(
      startNegotiationSchema.safeParse({ minPaise: 600_000, maxPaise: 900_000, minPricePaise: 1 })
        .success,
    ).toBe(false);
  });
});

describe('accept / counter / cancel requests', () => {
  it('takes the seller price or the buyer form', () => {
    expect(sellerAcceptSchema.parse({ pricePaise: 800_000 })).toEqual({ pricePaise: 800_000 });
    expect(acceptNegotiationSchema.parse({})).toEqual({});
    expect(acceptNegotiationSchema.parse({ pricePaise: 800_000 })).toEqual({ pricePaise: 800_000 });
    expect(acceptNegotiationSchema.safeParse({ pricePaise: 800_050 }).success).toBe(false);
    expect(sellerCounterSchema.parse({ pricePaise: 1_300_000 })).toEqual({ pricePaise: 1_300_000 });
    expect(counterNegotiationSchema.parse({ pricePaise: 1_300_000 })).toEqual({
      pricePaise: 1_300_000,
    });
    expect(counterNegotiationSchema.parse({ minPaise: 700_000, maxPaise: 800_000 })).toEqual({
      minPaise: 700_000,
      maxPaise: 800_000,
    });
    expect(counterNegotiationSchema.safeParse({}).success).toBe(false);
    expect(
      counterNegotiationSchema.safeParse({ pricePaise: 1_300_000, minPaise: 700_000 }).success,
    ).toBe(false);
    expect(cancelReservationSchema.parse({})).toEqual({});
    expect(cancelReservationSchema.safeParse({ reason: 'x' }).success).toBe(false);
  });
});

const negotiation = {
  id: ID,
  listingId: ID,
  conversationId: ID,
  role: 'seller',
  status: 'awaiting_seller',
  closedReason: null,
  declinedAutomatically: false,
  proposals: 1,
  maxProposals: 3,
  isBackup: false,
  agreedPricePaise: null,
  expiresAt: AT,
  createdAt: AT,
  updatedAt: AT,
  closedAt: null,
  offers: [
    {
      id: ID,
      round: 1,
      kind: 'buyer_range',
      minPaise: 600_000,
      maxPaise: 900_000,
      pricePaise: null,
      message: null,
      status: 'pending',
      acceptedPricePaise: null,
      createdAt: AT,
      expiresAt: AT,
      respondedAt: null,
    },
  ],
  allowedActions: ['accept', 'counter', 'decline'],
  reservation: null,
};

describe('negotiationSchema', () => {
  it('describes a negotiation for one member', () => {
    expect(negotiationSchema.parse(negotiation)).toEqual(negotiation);
  });

  it('only knows the visible closed reasons', () => {
    expect(negotiationSchema.safeParse({ ...negotiation, closedReason: 'declined' }).success).toBe(
      true,
    );
    expect(
      negotiationSchema.safeParse({ ...negotiation, closedReason: 'below_minimum' }).success,
    ).toBe(false);
    expect(negotiationSchema.safeParse({ ...negotiation, closedReason: 'by_seller' }).success).toBe(
      false,
    );
  });

  it('strips anything private', () => {
    const parsed = negotiationSchema.parse({
      ...negotiation,
      minPricePaise: 500_000,
      declineReason: 'below_minimum',
    });
    expect(parsed).not.toHaveProperty('minPricePaise');
    expect(parsed).not.toHaveProperty('declineReason');
  });
});

describe('negotiationsQuerySchema', () => {
  it('parses role, open, cursor and limit', () => {
    expect(negotiationsQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(negotiationsQuerySchema.parse({ role: 'buyer', open: 'true', limit: '5' })).toEqual({
      role: 'buyer',
      open: true,
      limit: 5,
    });
    expect(negotiationsQuerySchema.parse({ open: 'false' })).toMatchObject({ open: false });
    expect(negotiationsQuerySchema.safeParse({ role: 'admin' }).success).toBe(false);
    expect(negotiationsQuerySchema.safeParse({ open: 'yes' }).success).toBe(false);
  });
});

describe('listingOfferStateSchema', () => {
  const state = {
    canStart: false,
    reason: OfferErrorCode.Cooldown,
    retryAt: AT,
    minOfferPaise: 600_000,
    askingPaise: 1_500_000,
    minOfferPercent: 40,
    maxProposals: 3,
    openNegotiation: null,
    reservedForYou: false,
    reservationExpiresAt: null,
    isReserved: true,
  };

  it('describes what the caller can do', () => {
    expect(listingOfferStateSchema.parse(state)).toEqual(state);
    expect(
      listingOfferStateSchema.parse({
        ...state,
        canStart: true,
        reason: null,
        retryAt: null,
        openNegotiation: { ...negotiation, role: 'buyer', allowedActions: ['withdraw'] },
      }).openNegotiation?.role,
    ).toBe('buyer');
  });

  it('only gives offer error codes as the reason', () => {
    expect(
      listingOfferStateSchema.safeParse({ ...state, reason: 'auth.unauthenticated' }).success,
    ).toBe(false);
  });
});

describe('offerMessageDataSchema', () => {
  it('reads the stored card data of each kind', () => {
    expect(
      offerMessageDataSchema.safeParse({
        negotiationId: ID,
        offerId: ID,
        round: 1,
        kind: 'buyer_range',
        minPaise: 600_000,
        maxPaise: 900_000,
        message: 'Cash',
      }).success,
    ).toBe(true);
    expect(
      offerMessageDataSchema.safeParse({
        negotiationId: ID,
        offerId: ID,
        round: 1,
        kind: 'seller_counter',
        pricePaise: 1_300_000,
      }).success,
    ).toBe(true);
    expect(offerMessageDataSchema.safeParse({ offerId: ID }).success).toBe(false);
  });
});

import { LISTING_STATUSES, type ListingStatus } from '@bholtav/shared-types';
import { describe, expect, it } from 'vitest';
import {
  allowedOfferActions,
  canStartNegotiation,
  checkBuyerRange,
  checkSellerAcceptPrice,
  checkSellerCounter,
  declinedAutomaticallyFor,
  firstOfferOutcome,
  isBackupNegotiation,
  isBelowHiddenMinimum,
  isExpired,
  listingTakesOffers,
  lowestOfferPricePaise,
  type MarketplaceSettings,
  marketplaceSettingsSchema,
  minimumOfferPaise,
  NEGOTIATION_DECLINE_REASONS,
  NEGOTIATION_STATUSES,
  NEGOTIATION_SYSTEM_EVENTS,
  type NegotiationAction,
  type NegotiationActor,
  type NegotiationStatus,
  negotiationTransition,
  negotiationWindowStart,
  OFFER_ACTIONS,
  OfferErrorCode,
  offerExpiresAt,
  reservationExpiresAt,
  type TransitionContext,
  visibleClosedReason,
} from './bargaining.js';

/** The brief's default values (§8.4). In production they come from the database. */
const SETTINGS: MarketplaceSettings = {
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
};

const HOUR = 3_600_000;
const NOW = new Date('2026-12-23T10:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);

describe('marketplaceSettingsSchema', () => {
  it('accepts the defaults and refuses out-of-range values', () => {
    expect(marketplaceSettingsSchema.parse(SETTINGS)).toEqual(SETTINGS);
    expect(marketplaceSettingsSchema.safeParse({ ...SETTINGS, minOfferPercent: 0 }).success).toBe(
      false,
    );
    expect(marketplaceSettingsSchema.safeParse({ ...SETTINGS, minOfferPercent: 101 }).success).toBe(
      false,
    );
    expect(marketplaceSettingsSchema.safeParse({ ...SETTINGS, maxBuyerProposals: 0 }).success).toBe(
      false,
    );
  });
});

describe('time helpers', () => {
  it('computes deadlines from the settings', () => {
    expect(offerExpiresAt(NOW, SETTINGS).toISOString()).toBe('2026-12-24T10:00:00.000Z');
    expect(reservationExpiresAt(NOW, { ...SETTINGS, reservationHours: 2 }).toISOString()).toBe(
      '2026-12-23T12:00:00.000Z',
    );
    expect(negotiationWindowStart(NOW, SETTINGS).toISOString()).toBe('2026-12-16T10:00:00.000Z');
  });

  it('treats a deadline equal to now as passed, and no deadline as never', () => {
    expect(isExpired(NOW, NOW)).toBe(true);
    expect(isExpired(ago(-1), NOW)).toBe(false);
    expect(isExpired(ago(1).toISOString(), NOW)).toBe(true);
    expect(isExpired(null, NOW)).toBe(false);
  });
});

describe('minimum offer (40% floor)', () => {
  it('is minOfferPercent of the asking price, rounded up to the paisa', () => {
    expect(minimumOfferPaise(1_500_000, SETTINGS)).toBe(600_000);
    // 40% of Rs 999 = Rs 399.60.
    expect(minimumOfferPaise(99_900, SETTINGS)).toBe(39_960);
    // 33% of Rs 1 = 33 paise; 33% of Rs 7 = 231 paise.
    expect(minimumOfferPaise(100, { ...SETTINGS, minOfferPercent: 33 })).toBe(33);
    expect(minimumOfferPaise(700, { ...SETTINGS, minOfferPercent: 33 })).toBe(231);
    // Rounds up: 33% of 101 paise = 33.33 → 34.
    expect(minimumOfferPaise(101, { ...SETTINGS, minOfferPercent: 33 })).toBe(34);
    expect(minimumOfferPaise(10_000_000_000, SETTINGS)).toBe(4_000_000_000);
    expect(minimumOfferPaise(1_500_000, { ...SETTINGS, minOfferPercent: 100 })).toBe(1_500_000);
  });

  it('has a lowest typeable price in whole rupees, never above the asking price', () => {
    expect(lowestOfferPricePaise(99_900, SETTINGS)).toBe(40_000);
    expect(lowestOfferPricePaise(1_500_000, SETTINGS)).toBe(600_000);
    expect(lowestOfferPricePaise(100, SETTINGS)).toBe(100);
  });
});

describe('checkBuyerRange', () => {
  const check = (minPaise: number, maxPaise: number, askingPaise = 1_500_000) =>
    checkBuyerRange({ minPaise, maxPaise, askingPaise, settings: SETTINGS });

  it('accepts a range between the floor and the asking price', () => {
    expect(check(600_000, 1_500_000)).toBeNull();
    expect(check(1_000_000, 1_000_000)).toBeNull();
    expect(check(1_200_000, 1_400_000)).toBeNull();
  });

  it('refuses a maximum above the asking price', () => {
    expect(check(1_000_000, 1_500_100)).toBe(OfferErrorCode.RangeAboveAsking);
  });

  it('refuses a minimum below the floor (not the hidden minimum)', () => {
    expect(check(599_900, 1_000_000)).toBe(OfferErrorCode.RangeBelowMinimum);
    // Rs 999 asking: Rs 399 is below Rs 399.60, Rs 400 is fine.
    expect(check(39_900, 50_000, 99_900)).toBe(OfferErrorCode.RangeBelowMinimum);
    expect(check(40_000, 50_000, 99_900)).toBeNull();
  });

  it('refuses invalid ranges', () => {
    expect(check(1_000_000, 900_000)).toBe(OfferErrorCode.RangeInvalid);
    expect(check(1_000_050, 1_100_000)).toBe(OfferErrorCode.RangeInvalid);
    expect(check(0, 1_100_000)).toBe(OfferErrorCode.RangeInvalid);
    expect(check(-100, 1_100_000)).toBe(OfferErrorCode.RangeInvalid);
    expect(check(Number.NaN, 1_100_000)).toBe(OfferErrorCode.RangeInvalid);
    expect(check(1_000_000, 1.5)).toBe(OfferErrorCode.RangeInvalid);
  });

  it('uses the current asking price and the configured percent', () => {
    expect(
      checkBuyerRange({
        minPaise: 700_000,
        maxPaise: 900_000,
        askingPaise: 1_000_000,
        settings: { ...SETTINGS, minOfferPercent: 75 },
      }),
    ).toBe(OfferErrorCode.RangeBelowMinimum);
  });
});

describe('isBelowHiddenMinimum', () => {
  it('declines automatically only when the maximum is below the hidden minimum', () => {
    expect(isBelowHiddenMinimum(999_900, 1_000_000)).toBe(true);
    expect(isBelowHiddenMinimum(1_000_000, 1_000_000)).toBe(false);
    expect(isBelowHiddenMinimum(1_200_000, 1_000_000)).toBe(false);
    expect(isBelowHiddenMinimum(100, null)).toBe(false);
  });
});

describe('checkSellerCounter', () => {
  const check = (pricePaise: number) =>
    checkSellerCounter({ pricePaise, buyerMaxPaise: 1_200_000, askingPaise: 1_500_000 });

  it('needs a price above the buyer maximum and at most the asking price', () => {
    expect(check(1_200_100)).toBeNull();
    expect(check(1_500_000)).toBeNull();
    expect(check(1_200_000)).toBe(OfferErrorCode.CounterOutOfRange);
    expect(check(1_100_000)).toBe(OfferErrorCode.CounterOutOfRange);
    expect(check(1_500_100)).toBe(OfferErrorCode.CounterOutOfRange);
    expect(check(1_300_050)).toBe(OfferErrorCode.CounterOutOfRange);
  });
});

describe('checkSellerAcceptPrice', () => {
  const check = (pricePaise: number) =>
    checkSellerAcceptPrice({ pricePaise, minPaise: 1_000_000, maxPaise: 1_200_000 });

  it('needs a price inside the buyer range', () => {
    expect(check(1_000_000)).toBeNull();
    expect(check(1_100_000)).toBeNull();
    expect(check(1_200_000)).toBeNull();
    expect(check(999_900)).toBe(OfferErrorCode.AcceptPriceOutOfRange);
    expect(check(1_200_100)).toBe(OfferErrorCode.AcceptPriceOutOfRange);
    expect(check(1_100_050)).toBe(OfferErrorCode.AcceptPriceOutOfRange);
  });
});

describe('listings and backup offers', () => {
  it('takes offers on active and reserved listings only', () => {
    for (const status of LISTING_STATUSES) {
      expect(listingTakesOffers(status), status).toBe(status === 'active' || status === 'reserved');
    }
  });

  it('marks offers of other buyers on a reserved listing as backup offers', () => {
    expect(
      isBackupNegotiation({ listingStatus: 'reserved', reservedBuyerId: 'a', buyerId: 'b' }),
    ).toBe(true);
    expect(
      isBackupNegotiation({ listingStatus: 'reserved', reservedBuyerId: 'a', buyerId: 'a' }),
    ).toBe(false);
    expect(
      isBackupNegotiation({ listingStatus: 'active', reservedBuyerId: null, buyerId: 'b' }),
    ).toBe(false);
  });
});

describe('canStartNegotiation', () => {
  const base = {
    now: NOW,
    isOwnListing: false,
    listingStatus: 'active' as ListingStatus,
    openToOffers: true,
    isReservedBuyer: false,
    hasOpenNegotiation: false,
    lastEndedAt: null,
    recentNegotiations: 0,
    oldestRecentCreatedAt: null,
    settings: SETTINGS,
  };

  it('lets a buyer start on an active or reserved listing (a backup offer)', () => {
    expect(canStartNegotiation(base)).toEqual({ ok: true });
    expect(canStartNegotiation({ ...base, listingStatus: 'reserved' })).toEqual({ ok: true });
  });

  it('refuses the seller', () => {
    expect(canStartNegotiation({ ...base, isOwnListing: true })).toEqual({
      ok: false,
      code: OfferErrorCode.OwnListing,
      retryAt: null,
    });
  });

  it('refuses listings that do not take offers', () => {
    for (const status of LISTING_STATUSES.filter((s) => s !== 'active' && s !== 'reserved')) {
      expect(canStartNegotiation({ ...base, listingStatus: status }), status).toMatchObject({
        ok: false,
        code: OfferErrorCode.ListingUnavailable,
      });
    }
    expect(canStartNegotiation({ ...base, openToOffers: false })).toMatchObject({
      code: OfferErrorCode.NotOpenToOffers,
    });
  });

  it('refuses the buyer the listing is reserved for, and a second open negotiation', () => {
    expect(
      canStartNegotiation({ ...base, listingStatus: 'reserved', isReservedBuyer: true }),
    ).toMatchObject({ code: OfferErrorCode.NotAllowed });
    expect(canStartNegotiation({ ...base, hasOpenNegotiation: true })).toMatchObject({
      code: OfferErrorCode.AlreadyNegotiating,
    });
  });

  it('waits the cooldown after the last negotiation ended', () => {
    expect(canStartNegotiation({ ...base, lastEndedAt: ago(5), recentNegotiations: 1 })).toEqual({
      ok: false,
      code: OfferErrorCode.Cooldown,
      retryAt: ago(-1),
    });
    expect(canStartNegotiation({ ...base, lastEndedAt: ago(6), recentNegotiations: 1 })).toEqual({
      ok: true,
    });
    expect(
      canStartNegotiation({
        ...base,
        lastEndedAt: ago(1),
        settings: { ...SETTINGS, negotiationCooldownHours: 0 },
      }),
    ).toEqual({ ok: true });
  });

  it('allows at most maxNegotiationsPerWindow per rolling window', () => {
    expect(
      canStartNegotiation({
        ...base,
        lastEndedAt: ago(10),
        recentNegotiations: 2,
        oldestRecentCreatedAt: ago(48),
      }),
    ).toEqual({
      ok: false,
      code: OfferErrorCode.LimitReached,
      retryAt: new Date(ago(48).getTime() + 7 * 24 * HOUR),
    });
    expect(
      canStartNegotiation({ ...base, recentNegotiations: 2, oldestRecentCreatedAt: null }),
    ).toEqual({ ok: false, code: OfferErrorCode.LimitReached, retryAt: null });
    expect(
      canStartNegotiation({ ...base, recentNegotiations: 1, oldestRecentCreatedAt: ago(48) }),
    ).toEqual({ ok: true });
  });

  it('checks in a fixed order (own listing first, limit last)', () => {
    expect(
      canStartNegotiation({
        ...base,
        isOwnListing: true,
        listingStatus: 'sold',
        hasOpenNegotiation: true,
        recentNegotiations: 5,
      }),
    ).toMatchObject({ code: OfferErrorCode.OwnListing });
    expect(
      canStartNegotiation({
        ...base,
        hasOpenNegotiation: true,
        lastEndedAt: ago(1),
        recentNegotiations: 5,
      }),
    ).toMatchObject({ code: OfferErrorCode.AlreadyNegotiating });
    expect(
      canStartNegotiation({ ...base, lastEndedAt: ago(1), recentNegotiations: 5 }),
    ).toMatchObject({ code: OfferErrorCode.Cooldown });
  });
});

describe('firstOfferOutcome', () => {
  it('auto-declines a first offer below the hidden minimum', () => {
    expect(firstOfferOutcome(false)).toEqual({
      status: 'awaiting_seller',
      declineReason: null,
      offerStatus: 'pending',
    });
    expect(firstOfferOutcome(true)).toEqual({
      status: 'declined',
      declineReason: 'below_minimum',
      offerStatus: 'declined',
    });
  });
});

describe('negotiationTransition', () => {
  const ACTORS: readonly NegotiationActor[] = ['buyer', 'seller', 'system'];
  const ACTIONS: readonly NegotiationAction[] = [...OFFER_ACTIONS, ...NEGOTIATION_SYSTEM_EVENTS];
  const CONTEXT: TransitionContext = {
    maxProposals: 3,
    expired: false,
    listingStatus: 'active',
  };

  /**
   * Expected outcome of every (status × action × actor) on an active listing, before the deadline,
   * with proposals left: the next status, or the error code.
   */
  function expected(
    status: NegotiationStatus,
    action: NegotiationAction,
    actor: NegotiationActor,
  ): NegotiationStatus | OfferErrorCode {
    const system = (NEGOTIATION_SYSTEM_EVENTS as readonly string[]).includes(action);
    if (system !== (actor === 'system')) return OfferErrorCode.NotAllowed;
    if (action === 'decline' && actor !== 'seller') return OfferErrorCode.NotAllowed;
    if (action === 'withdraw' && actor !== 'buyer') return OfferErrorCode.NotAllowed;
    if (status !== 'awaiting_seller' && status !== 'awaiting_buyer') {
      return OfferErrorCode.InvalidState;
    }
    if (action === 'expire') return OfferErrorCode.InvalidState; // not expired yet
    if (action === 'listing_sold' || action === 'listing_unavailable') return 'declined';
    if (action === 'withdraw') return 'withdrawn';
    const turn = status === (actor === 'seller' ? 'awaiting_seller' : 'awaiting_buyer');
    if (!turn) return OfferErrorCode.InvalidState;
    if (action === 'accept') return 'accepted';
    if (action === 'decline') return 'declined';
    return actor === 'seller' ? 'awaiting_buyer' : 'awaiting_seller';
  }

  it('covers every status × action × actor', () => {
    let combinations = 0;
    for (const status of NEGOTIATION_STATUSES) {
      for (const action of ACTIONS) {
        for (const actor of ACTORS) {
          const result = negotiationTransition({ status, proposals: 1 }, action, actor, CONTEXT);
          const outcome = result.ok ? result.transition.status : result.code;
          expect(outcome, `${status} ${action} ${actor}`).toBe(expected(status, action, actor));
          combinations += 1;
        }
      }
    }
    expect(combinations).toBe(6 * 7 * 3);
  });

  it('seller accept: accepted, reserves, closes', () => {
    const result = negotiationTransition(
      { status: 'awaiting_seller', proposals: 2 },
      'accept',
      'seller',
      CONTEXT,
    );
    expect(result).toEqual({
      ok: true,
      transition: {
        status: 'accepted',
        declineReason: null,
        proposals: 2,
        currentOfferStatus: 'accepted',
        newOffer: null,
        closes: true,
        accepts: true,
      },
    });
  });

  it('seller counter: awaiting_buyer with a new pending seller counter', () => {
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 1 },
        'counter',
        'seller',
        CONTEXT,
      ),
    ).toEqual({
      ok: true,
      transition: {
        status: 'awaiting_buyer',
        declineReason: null,
        proposals: 1,
        currentOfferStatus: 'countered',
        newOffer: { kind: 'seller_counter', status: 'pending' },
        closes: false,
        accepts: false,
      },
    });
  });

  it('seller decline: declined by the seller', () => {
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 1 },
        'decline',
        'seller',
        CONTEXT,
      ),
    ).toMatchObject({
      ok: true,
      transition: {
        status: 'declined',
        declineReason: 'by_seller',
        currentOfferStatus: 'declined',
      },
    });
  });

  it('buyer accept counter: accepted, reserves', () => {
    expect(
      negotiationTransition({ status: 'awaiting_buyer', proposals: 1 }, 'accept', 'buyer', CONTEXT),
    ).toMatchObject({
      ok: true,
      transition: { status: 'accepted', currentOfferStatus: 'accepted', accepts: true },
    });
  });

  it('buyer counter back: a new pending range, one more proposal', () => {
    expect(
      negotiationTransition(
        { status: 'awaiting_buyer', proposals: 1 },
        'counter',
        'buyer',
        CONTEXT,
      ),
    ).toEqual({
      ok: true,
      transition: {
        status: 'awaiting_seller',
        declineReason: null,
        proposals: 2,
        currentOfferStatus: 'countered',
        newOffer: { kind: 'buyer_range', status: 'pending' },
        closes: false,
        accepts: false,
      },
    });
  });

  it('buyer counter back below the hidden minimum: declined automatically', () => {
    expect(
      negotiationTransition({ status: 'awaiting_buyer', proposals: 2 }, 'counter', 'buyer', {
        ...CONTEXT,
        belowHiddenMinimum: true,
      }),
    ).toEqual({
      ok: true,
      transition: {
        status: 'declined',
        declineReason: 'below_minimum',
        proposals: 3,
        currentOfferStatus: 'countered',
        newOffer: { kind: 'buyer_range', status: 'declined' },
        closes: true,
        accepts: false,
      },
    });
  });

  it('allows at most maxProposals buyer proposals', () => {
    expect(
      negotiationTransition(
        { status: 'awaiting_buyer', proposals: 3 },
        'counter',
        'buyer',
        CONTEXT,
      ),
    ).toEqual({ ok: false, code: OfferErrorCode.MaxRounds });
    expect(
      negotiationTransition({ status: 'awaiting_buyer', proposals: 3 }, 'counter', 'buyer', {
        ...CONTEXT,
        maxProposals: 4,
      }).ok,
    ).toBe(true);
    // The seller can still counter in the last round.
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 3 },
        'counter',
        'seller',
        CONTEXT,
      ).ok,
    ).toBe(true);
  });

  it('buyer withdraw: from either open status', () => {
    for (const status of ['awaiting_seller', 'awaiting_buyer'] as const) {
      expect(
        negotiationTransition({ status, proposals: 1 }, 'withdraw', 'buyer', CONTEXT),
      ).toMatchObject({
        ok: true,
        transition: { status: 'withdrawn', currentOfferStatus: 'withdrawn', closes: true },
      });
    }
  });

  it('refuses every member action after the deadline (even before the job ran)', () => {
    for (const status of ['awaiting_seller', 'awaiting_buyer'] as const) {
      for (const action of OFFER_ACTIONS) {
        for (const actor of ['buyer', 'seller'] as const) {
          const result = negotiationTransition({ status, proposals: 1 }, action, actor, {
            ...CONTEXT,
            expired: true,
          });
          if (expected(status, action, actor) === OfferErrorCode.NotAllowed) {
            expect(result).toEqual({ ok: false, code: OfferErrorCode.NotAllowed });
          } else {
            expect(result, `${status} ${action} ${actor}`).toEqual({
              ok: false,
              code: OfferErrorCode.Expired,
            });
          }
        }
      }
    }
  });

  it('expire: only after the deadline, only while open', () => {
    for (const status of ['awaiting_seller', 'awaiting_buyer'] as const) {
      expect(
        negotiationTransition({ status, proposals: 1 }, 'expire', 'system', {
          ...CONTEXT,
          expired: true,
        }),
      ).toMatchObject({
        ok: true,
        transition: { status: 'expired', currentOfferStatus: 'expired', declineReason: null },
      });
    }
    expect(
      negotiationTransition({ status: 'accepted', proposals: 1 }, 'expire', 'system', {
        ...CONTEXT,
        expired: true,
      }),
    ).toEqual({ ok: false, code: OfferErrorCode.InvalidState });
  });

  it('listing sold / unavailable: declined with that reason from either open status', () => {
    for (const status of ['awaiting_seller', 'awaiting_buyer'] as const) {
      for (const action of ['listing_sold', 'listing_unavailable'] as const) {
        expect(
          negotiationTransition({ status, proposals: 1 }, action, 'system', {
            ...CONTEXT,
            listingStatus: 'sold',
          }),
        ).toMatchObject({
          ok: true,
          transition: { status: 'declined', declineReason: action, currentOfferStatus: 'declined' },
        });
      }
    }
  });

  it('cannot accept while the listing is reserved (a backup offer) or unavailable', () => {
    const reserved = { ...CONTEXT, listingStatus: 'reserved' as const };
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 1 },
        'accept',
        'seller',
        reserved,
      ),
    ).toEqual({ ok: false, code: OfferErrorCode.ListingReserved });
    expect(
      negotiationTransition(
        { status: 'awaiting_buyer', proposals: 1 },
        'accept',
        'buyer',
        reserved,
      ),
    ).toEqual({ ok: false, code: OfferErrorCode.ListingReserved });
    // A backup offer can still be countered and declined.
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 1 },
        'counter',
        'seller',
        reserved,
      ).ok,
    ).toBe(true);
    expect(
      negotiationTransition(
        { status: 'awaiting_seller', proposals: 1 },
        'decline',
        'seller',
        reserved,
      ).ok,
    ).toBe(true);
    for (const listingStatus of ['sold', 'archived', 'expired', 'removed'] as const) {
      const context = { ...CONTEXT, listingStatus };
      expect(
        negotiationTransition(
          { status: 'awaiting_seller', proposals: 1 },
          'accept',
          'seller',
          context,
        ),
      ).toEqual({ ok: false, code: OfferErrorCode.ListingUnavailable });
      expect(
        negotiationTransition(
          { status: 'awaiting_seller', proposals: 1 },
          'counter',
          'seller',
          context,
        ),
      ).toEqual({ ok: false, code: OfferErrorCode.ListingUnavailable });
      // Leaving is always possible.
      expect(
        negotiationTransition(
          { status: 'awaiting_seller', proposals: 1 },
          'withdraw',
          'buyer',
          context,
        ).ok,
      ).toBe(true);
    }
  });
});

describe('allowedOfferActions', () => {
  const CONTEXT = { maxProposals: 3, expired: false, listingStatus: 'active' as const };

  it('lists the buttons of each side', () => {
    expect(
      allowedOfferActions({ status: 'awaiting_seller', proposals: 1 }, 'seller', CONTEXT),
    ).toEqual(['accept', 'counter', 'decline']);
    expect(
      allowedOfferActions({ status: 'awaiting_seller', proposals: 1 }, 'buyer', CONTEXT),
    ).toEqual(['withdraw']);
    expect(
      allowedOfferActions({ status: 'awaiting_buyer', proposals: 1 }, 'buyer', CONTEXT),
    ).toEqual(['accept', 'counter', 'withdraw']);
    expect(
      allowedOfferActions({ status: 'awaiting_buyer', proposals: 1 }, 'seller', CONTEXT),
    ).toEqual([]);
  });

  it('hides counter back after the last proposal, accept on backups, all when expired or closed', () => {
    expect(
      allowedOfferActions({ status: 'awaiting_buyer', proposals: 3 }, 'buyer', CONTEXT),
    ).toEqual(['accept', 'withdraw']);
    expect(
      allowedOfferActions({ status: 'awaiting_seller', proposals: 1 }, 'seller', {
        ...CONTEXT,
        listingStatus: 'reserved',
      }),
    ).toEqual(['counter', 'decline']);
    expect(
      allowedOfferActions({ status: 'awaiting_seller', proposals: 1 }, 'seller', {
        ...CONTEXT,
        expired: true,
      }),
    ).toEqual([]);
    for (const status of ['accepted', 'declined', 'expired', 'withdrawn'] as const) {
      expect(allowedOfferActions({ status, proposals: 1 }, 'buyer', CONTEXT)).toEqual([]);
      expect(allowedOfferActions({ status, proposals: 1 }, 'seller', CONTEXT)).toEqual([]);
    }
  });
});

describe('what members see of a decline', () => {
  it('never tells the buyer that a decline was automatic', () => {
    expect(visibleClosedReason('by_seller')).toBe('declined');
    expect(visibleClosedReason('below_minimum')).toBe('declined');
    expect(visibleClosedReason('listing_sold')).toBe('listing_sold');
    expect(visibleClosedReason('listing_unavailable')).toBe('listing_unavailable');
    expect(visibleClosedReason(null)).toBeNull();
    for (const reason of NEGOTIATION_DECLINE_REASONS) {
      expect(declinedAutomaticallyFor('buyer', reason)).toBe(false);
      expect(declinedAutomaticallyFor('seller', reason)).toBe(reason === 'below_minimum');
    }
    expect(declinedAutomaticallyFor('seller', null)).toBe(false);
  });
});

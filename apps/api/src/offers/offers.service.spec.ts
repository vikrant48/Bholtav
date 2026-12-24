import type * as DbModule from '@bholtav/db';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  type Conversation as ConversationRow,
  enqueueListingEvent,
  type Negotiation,
  type Offer,
  type Tx,
} from '@bholtav/db';
import { ChatErrorCode, type MarketplaceSettings, OfferErrorCode } from '@bholtav/validation';
import type { ChatBroadcaster } from '../chat/chat-broadcaster.js';
import type { ChatService } from '../chat/chat.service.js';
import { lockActiveUser } from '../common/active-user.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import type { ListingsCache } from '../listings/listings.cache.js';
import type { BlocksService } from '../moderation/blocks.service.js';
import type { NewAccountLimitsService } from '../moderation/new-account-limits.service.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { MarketplaceSettingsService } from './marketplace-settings.service.js';
import type { OfferViewsService } from './offer-views.service.js';
import type { OfferListing, OffersRepository } from './offers.repository.js';
import { OffersService } from './offers.service.js';

vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));
vi.mock('@bholtav/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  enqueueOfferEvent: vi.fn().mockResolvedValue('event-id'),
  enqueueListingEvent: vi.fn().mockResolvedValue('event-id'),
}));

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const STRANGER = '0193f1a2-0000-7000-8000-000000000b99';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CONVERSATION = '0193f1a2-0000-7000-8000-0000000000c1';
const NEGOTIATION = '0193f1a2-0000-7000-8000-0000000000f0';
const OFFER = '0193f1a2-0000-7000-8000-0000000000f1';
const KEY = '5b0c1d0e-1111-4222-8333-944455556666';
const tx = {} as unknown as Tx;

const NOW = new Date('2026-12-23T10:00:00.000Z');
const LATER = new Date('2026-12-24T10:00:00.000Z');

const settings: MarketplaceSettings = {
  minOfferPercent: 40,
  maxBuyerProposals: 3,
  offerExpiryHours: 24,
  reservationHours: 24,
  negotiationCooldownHours: 6,
  maxNegotiationsPerWindow: 2,
  negotiationWindowDays: 7,
};

const listing: OfferListing = {
  id: LISTING,
  sellerId: SELLER,
  status: 'active',
  pricePaise: 1_500_000,
  minPricePaise: 1_200_000,
  openToOffers: true,
  sellerStatus: 'active',
};

const conversation = {
  id: CONVERSATION,
  listingId: LISTING,
  buyerId: BUYER,
  sellerId: SELLER,
  dealAcceptedAt: null,
} as ConversationRow;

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
    createdAt: NOW,
    updatedAt: NOW,
    closedAt: null,
    ...overrides,
  };
}

function offer(overrides: Partial<Offer> = {}): Offer {
  return {
    id: OFFER,
    negotiationId: NEGOTIATION,
    round: 1,
    kind: 'buyer_range',
    minPaise: 1_200_000,
    maxPaise: 1_300_000,
    pricePaise: null,
    message: null,
    status: 'pending',
    acceptedPricePaise: null,
    createdAt: NOW,
    expiresAt: LATER,
    respondedAt: null,
    ...overrides,
  };
}

interface State {
  listing?: OfferListing | undefined;
  negotiation?: Negotiation;
  current?: Offer;
  reservation?: { id: string; buyerId: string };
  history?: Partial<{
    hasOpen: boolean;
    lastEndedAt: Date | null;
    recentCount: number;
    oldestRecentCreatedAt: Date | null;
  }>;
  claim?:
    { kind: 'new' } | { kind: 'replay'; status: number; body: unknown } | { kind: 'mismatch' };
  now?: Date;
}

function setup(state: State = {}) {
  const current = state.negotiation ?? negotiation();
  const repository = {
    primary: { transaction: (run: (t: Tx) => Promise<unknown>) => run(tx) },
    clock: vi.fn().mockResolvedValue(state.now ?? NOW),
    findListing: vi.fn().mockResolvedValue('listing' in state ? state.listing : listing),
    lockListing: vi.fn().mockResolvedValue('listing' in state ? state.listing : listing),
    findNegotiation: vi.fn().mockResolvedValue(current),
    lockNegotiation: vi.fn().mockResolvedValue(current),
    lockActiveReservation: vi.fn().mockResolvedValue(state.reservation),
    findActiveReservation: vi.fn().mockResolvedValue(state.reservation),
    buyerHistory: vi.fn().mockResolvedValue({
      hasOpen: false,
      lastEndedAt: null,
      recentCount: 0,
      oldestRecentCreatedAt: null,
      ...state.history,
    }),
    findOpenNegotiation: vi.fn().mockResolvedValue(undefined),
    lockOrCreateConversation: vi.fn().mockResolvedValue(conversation),
    lockConversation: vi.fn().mockResolvedValue(conversation),
    insertNegotiation: vi
      .fn()
      .mockImplementation((_tx: Tx, values: Partial<Negotiation>) =>
        Promise.resolve(negotiation({ ...values, currentOfferId: null })),
      ),
    updateNegotiation: vi
      .fn()
      .mockImplementation((_tx: Tx, _id: string, values: Partial<Negotiation>) =>
        Promise.resolve(negotiation({ ...current, ...values })),
      ),
    insertOffer: vi
      .fn()
      .mockImplementation((_tx: Tx, values: Partial<Offer>) =>
        Promise.resolve(offer({ ...values, id: '0193f1a2-0000-7000-8000-0000000000f9' })),
      ),
    updateOffer: vi
      .fn()
      .mockImplementation((_tx: Tx, _id: string, values: Partial<Offer>) =>
        Promise.resolve(offer({ ...state.current, ...values })),
      ),
    offersByIds: vi.fn().mockResolvedValue(new Map([[OFFER, state.current ?? offer()]])),
    insertReservation: vi.fn().mockResolvedValue({ id: 'r1', status: 'active' }),
    setListingStatus: vi.fn().mockResolvedValue(undefined),
    markDealAccepted: vi.fn().mockResolvedValue(undefined),
    insertOfferCard: vi.fn().mockResolvedValue({
      row: { id: 'm1', conversationId: CONVERSATION },
      createdAtExact: '2026-12-23T10:00:00.000001Z',
    }),
    insertSystemMessage: vi.fn().mockResolvedValue({
      row: { id: 'm2', conversationId: CONVERSATION },
      createdAtExact: '2026-12-23T10:00:00.000002Z',
    }),
    openNegotiationsOfListing: vi.fn().mockResolvedValue([]),
    negotiationsByIds: vi.fn().mockResolvedValue([current]),
  };
  const settingsService = {
    inTransaction: vi.fn().mockResolvedValue(settings),
    current: vi.fn().mockResolvedValue(settings),
  };
  const views = {
    negotiation: vi
      .fn()
      .mockImplementation((viewerId: string, row: Negotiation) =>
        Promise.resolve({ id: row.id, viewerId }),
      ),
    negotiations: vi
      .fn()
      .mockImplementation((viewerId: string, rows: Negotiation[]) =>
        Promise.resolve(new Map(rows.map((row) => [row.id, { id: row.id, viewerId }]))),
      ),
  };
  const idempotency = {
    claim: vi.fn().mockResolvedValue(state.claim ?? { kind: 'new' }),
    complete: vi.fn().mockResolvedValue(undefined),
  };
  const chat = {
    views: vi
      .fn()
      .mockImplementation((viewerId: string, records: { row: { id: string } }[]) =>
        Promise.resolve(
          records.map(({ row }) => ({ id: row.id, conversationId: CONVERSATION, viewerId })),
        ),
      ),
  };
  const broadcaster = { messageTo: vi.fn(), offerUpdated: vi.fn() };
  const listingsCache = { invalidate: vi.fn().mockResolvedValue(undefined) };
  const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
  const blocks = { assertCanContact: vi.fn().mockResolvedValue(undefined) };
  const newAccountLimits = { assert: vi.fn().mockResolvedValue(undefined) };
  const service = new OffersService(
    repository as unknown as OffersRepository,
    settingsService as unknown as MarketplaceSettingsService,
    views as unknown as OfferViewsService,
    // A real instance (the class has no dependencies) with its two methods mocked.
    Object.assign(new IdempotencyRepository(), idempotency),
    chat as unknown as ChatService,
    broadcaster as unknown as ChatBroadcaster,
    listingsCache as unknown as ListingsCache,
    limiter as unknown as RateLimiter,
    blocks as unknown as BlocksService,
    newAccountLimits as unknown as NewAccountLimitsService,
  );
  return { service, repository, idempotency, broadcaster, chat, listingsCache, limiter, views };
}

async function rejection(promise: Promise<unknown>): Promise<{ status: number; message: unknown }> {
  try {
    await promise;
  } catch (error) {
    const http = error as { getStatus?: () => number; getResponse?: () => unknown };
    const response = http.getResponse?.() as { message?: unknown } | undefined;
    return { status: http.getStatus?.() ?? 500, message: response?.message };
  }
  throw new Error('expected a rejection');
}

beforeEach(() => {
  vi.mocked(lockActiveUser).mockResolvedValue(true);
});

describe('OffersService.start', () => {
  const range = { minPaise: 1_250_000, maxPaise: 1_300_000 };

  it('opens a negotiation with a pending range, a card for the seller and broadcasts per member', async () => {
    const { service, repository, idempotency, broadcaster, limiter } = setup();
    await service.start(BUYER, LISTING, range, KEY);
    expect(limiter.consume).toHaveBeenCalledWith('user:offer-start', BUYER, expect.anything());
    expect(repository.lockListing).toHaveBeenCalledBefore(repository.lockActiveReservation);
    expect(repository.insertNegotiation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ status: 'awaiting_seller', proposals: 1, expiresAt: LATER }),
    );
    expect(repository.insertOffer).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ round: 1, kind: 'buyer_range', status: 'pending', ...range }),
    );
    expect(repository.insertOfferCard).toHaveBeenCalledWith(
      tx,
      conversation,
      BUYER,
      'seller',
      expect.objectContaining({ round: 1, kind: 'buyer_range', ...range }),
    );
    expect(repository.insertSystemMessage).not.toHaveBeenCalled();
    expect(idempotency.complete).toHaveBeenCalledWith(tx, expect.anything(), 201, {
      negotiationId: NEGOTIATION,
    });
    // Each member gets their own message view and negotiation view.
    expect(broadcaster.messageTo.mock.calls.map((call: unknown[]) => call[0]).sort()).toEqual(
      [BUYER, SELLER].sort(),
    );
    expect(broadcaster.offerUpdated.mock.calls).toEqual(
      expect.arrayContaining([
        [
          BUYER,
          { conversationId: CONVERSATION, negotiation: { id: NEGOTIATION, viewerId: BUYER } },
        ],
        [
          SELLER,
          { conversationId: CONVERSATION, negotiation: { id: NEGOTIATION, viewerId: SELLER } },
        ],
      ]),
    );
  });

  it('declines at once below the hidden minimum, with the same notice as a manual decline', async () => {
    const { service, repository } = setup();
    await service.start(BUYER, LISTING, { minPaise: 1_000_000, maxPaise: 1_100_000 }, KEY);
    expect(repository.insertOffer).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ status: 'declined', respondedAt: NOW }),
    );
    expect(repository.updateNegotiation).toHaveBeenCalledWith(
      tx,
      NEGOTIATION,
      expect.objectContaining({
        status: 'declined',
        declineReason: 'below_minimum',
        expiresAt: null,
        closedAt: NOW,
      }),
    );
    expect(repository.insertSystemMessage).toHaveBeenCalledWith(tx, CONVERSATION, {
      code: 'offer.declined',
      params: {},
    });
    // The card never carries the hidden minimum.
    expect(JSON.stringify(repository.insertOfferCard.mock.calls)).not.toContain('1200000');
  });

  it('applies the 40% floor and the asking price cap', async () => {
    const { service } = setup();
    expect(
      await rejection(
        service.start(BUYER, LISTING, { minPaise: 500_000, maxPaise: 1_300_000 }, KEY),
      ),
    ).toEqual({
      status: 400,
      message: OfferErrorCode.RangeBelowMinimum,
    });
    expect(
      await rejection(
        service.start(BUYER, LISTING, { minPaise: 1_300_000, maxPaise: 1_600_000 }, KEY),
      ),
    ).toEqual({
      status: 400,
      message: OfferErrorCode.RangeAboveAsking,
    });
  });

  it('refuses own, sold, missing listings and the reserved buyer', async () => {
    expect(await rejection(setup().service.start(SELLER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.OwnListing,
    });
    const sold = setup({ listing: { ...listing, status: 'sold' } });
    expect(await rejection(sold.service.start(BUYER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.ListingUnavailable,
    });
    expect(sold.repository.insertNegotiation).not.toHaveBeenCalled();
    const missing = setup({ listing: undefined });
    await expect(missing.service.start(BUYER, LISTING, range, KEY)).rejects.toThrow(
      NotFoundException,
    );
    const reserved = setup({
      listing: { ...listing, status: 'reserved' },
      reservation: { id: 'r1', buyerId: BUYER },
    });
    await expect(reserved.service.start(BUYER, LISTING, range, KEY)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('applies the cooldown and the rolling limit', async () => {
    const cooling = setup({ history: { lastEndedAt: new Date(NOW.getTime() - 3600_000) } });
    expect(await rejection(cooling.service.start(BUYER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.Cooldown,
    });
    const limited = setup({ history: { recentCount: 2, oldestRecentCreatedAt: NOW } });
    expect(await rejection(limited.service.start(BUYER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.LimitReached,
    });
    const open = setup({ history: { hasOpen: true } });
    expect(await rejection(open.service.start(BUYER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.AlreadyNegotiating,
    });
  });

  it('refuses contact details in the note before a deal', async () => {
    const { service } = setup();
    expect(
      await rejection(
        service.start(BUYER, LISTING, { ...range, message: 'Call me on 98765 43210' }, KEY),
      ),
    ).toEqual({ status: 400, message: ChatErrorCode.ContactDetailsBlocked });
  });

  it('maps a concurrent open negotiation (unique index) to offer.already_negotiating', async () => {
    const { service, repository } = setup();
    repository.insertNegotiation.mockRejectedValueOnce(
      Object.assign(new Error('Failed query'), {
        cause: { code: '23505', constraint: 'negotiations_open_listing_buyer_key' },
      }),
    );
    expect(await rejection(service.start(BUYER, LISTING, range, KEY))).toEqual({
      status: 409,
      message: OfferErrorCode.AlreadyNegotiating,
    });
  });

  it('answers a retry with the first negotiation and broadcasts nothing', async () => {
    const { service, repository, broadcaster } = setup({
      claim: { kind: 'replay', status: 201, body: { negotiationId: NEGOTIATION } },
    });
    await service.start(BUYER, LISTING, range, KEY);
    expect(repository.lockListing).not.toHaveBeenCalled();
    expect(broadcaster.messageTo).not.toHaveBeenCalled();
    expect(broadcaster.offerUpdated).not.toHaveBeenCalled();
  });

  it('refuses a key reused for another request', async () => {
    const { service } = setup({ claim: { kind: 'mismatch' } });
    await expect(service.start(BUYER, LISTING, range, KEY)).rejects.toThrow(
      UnprocessableEntityException,
    );
  });
});

describe('OffersService.accept', () => {
  it('seller: accepts a price inside the range and reserves the listing for the buyer', async () => {
    const { service, repository, listingsCache } = setup();
    await service.accept(SELLER, NEGOTIATION, { pricePaise: 1_250_000 }, KEY);
    expect(repository.lockListing).toHaveBeenCalledBefore(repository.lockNegotiation);
    expect(repository.lockNegotiation).toHaveBeenCalledBefore(repository.lockActiveReservation);
    expect(repository.updateOffer).toHaveBeenCalledWith(tx, OFFER, {
      status: 'accepted',
      acceptedPricePaise: 1_250_000,
      respondedAt: NOW,
    });
    expect(repository.updateNegotiation).toHaveBeenCalledWith(tx, NEGOTIATION, {
      status: 'accepted',
      agreedPricePaise: 1_250_000,
      expiresAt: null,
      closedAt: NOW,
    });
    expect(repository.insertReservation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ buyerId: BUYER, pricePaise: 1_250_000, expiresAt: LATER }),
    );
    expect(repository.setListingStatus).toHaveBeenCalledWith(tx, LISTING, 'reserved');
    // Search indexing drops the reserved listing.
    expect(enqueueListingEvent).toHaveBeenCalledWith(
      tx,
      'listing.updated',
      { id: LISTING, sellerId: SELLER, status: 'reserved' },
      'active',
      { fields: ['status'] },
    );
    expect(repository.markDealAccepted).toHaveBeenCalledWith(tx, CONVERSATION, NOW);
    expect(repository.insertSystemMessage).toHaveBeenCalledWith(tx, CONVERSATION, {
      code: 'offer.accepted',
      params: {},
    });
    expect(listingsCache.invalidate).toHaveBeenCalledWith(LISTING);
  });

  it('seller: refuses a price outside the range, and the buyer form', async () => {
    const { service } = setup();
    expect(
      await rejection(service.accept(SELLER, NEGOTIATION, { pricePaise: 1_400_000 }, KEY)),
    ).toEqual({
      status: 400,
      message: OfferErrorCode.AcceptPriceOutOfRange,
    });
    await expect(service.accept(SELLER, NEGOTIATION, {}, KEY)).rejects.toThrow(BadRequestException);
  });

  it('buyer: accepts the seller counter at its price', async () => {
    const counter = offer({
      kind: 'seller_counter',
      minPaise: null,
      maxPaise: null,
      pricePaise: 1_400_000,
    });
    const { service, repository } = setup({
      negotiation: negotiation({ status: 'awaiting_buyer' }),
      current: counter,
    });
    await service.accept(BUYER, NEGOTIATION, {}, KEY);
    expect(repository.insertReservation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ pricePaise: 1_400_000 }),
    );
    await expect(service.accept(BUYER, NEGOTIATION, { pricePaise: 1 }, KEY)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('refuses an expired offer even before the expiry job, and changes nothing', async () => {
    const { service, repository } = setup({ now: LATER });
    expect(
      await rejection(service.accept(SELLER, NEGOTIATION, { pricePaise: 1_250_000 }, KEY)),
    ).toEqual({
      status: 409,
      message: OfferErrorCode.Expired,
    });
    expect(repository.updateOffer).not.toHaveBeenCalled();
    expect(repository.insertReservation).not.toHaveBeenCalled();
  });

  it('refuses a backup offer while the listing is reserved', async () => {
    const { service, repository } = setup({
      listing: { ...listing, status: 'reserved' },
      reservation: { id: 'r1', buyerId: STRANGER },
    });
    expect(
      await rejection(service.accept(SELLER, NEGOTIATION, { pricePaise: 1_250_000 }, KEY)),
    ).toEqual({
      status: 409,
      message: OfferErrorCode.ListingReserved,
    });
    expect(repository.setListingStatus).not.toHaveBeenCalled();
  });

  it('is 404 for anyone but the members', async () => {
    const { service } = setup();
    await expect(service.accept(STRANGER, NEGOTIATION, {}, KEY)).rejects.toThrow(NotFoundException);
  });

  it('refuses the wrong turn and closed negotiations', async () => {
    const waiting = setup({ negotiation: negotiation({ status: 'awaiting_buyer' }) });
    expect(
      await rejection(waiting.service.accept(SELLER, NEGOTIATION, { pricePaise: 1_250_000 }, KEY)),
    ).toEqual({
      status: 409,
      message: OfferErrorCode.InvalidState,
    });
    const closed = setup({
      negotiation: negotiation({ status: 'withdrawn', expiresAt: null, closedAt: NOW }),
    });
    await expect(
      closed.service.accept(SELLER, NEGOTIATION, { pricePaise: 1_250_000 }, KEY),
    ).rejects.toThrow(ConflictException);
  });
});

describe('OffersService.counter', () => {
  it('seller: counters with one price above the buyer maximum', async () => {
    const { service, repository } = setup();
    await service.counter(SELLER, NEGOTIATION, { pricePaise: 1_400_000 }, KEY);
    expect(repository.updateOffer).toHaveBeenCalledWith(tx, OFFER, {
      status: 'countered',
      respondedAt: NOW,
    });
    expect(repository.insertOffer).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        kind: 'seller_counter',
        round: 1,
        pricePaise: 1_400_000,
        status: 'pending',
      }),
    );
    expect(repository.updateNegotiation).toHaveBeenCalledWith(
      tx,
      NEGOTIATION,
      expect.objectContaining({ status: 'awaiting_buyer', expiresAt: LATER }),
    );
    expect(repository.insertOfferCard).toHaveBeenCalledWith(
      tx,
      conversation,
      SELLER,
      'buyer',
      expect.objectContaining({ kind: 'seller_counter', pricePaise: 1_400_000 }),
    );
    expect(
      await rejection(service.counter(SELLER, NEGOTIATION, { pricePaise: 1_300_000 }, KEY)),
    ).toEqual({
      status: 400,
      message: OfferErrorCode.CounterOutOfRange,
    });
  });

  const sellerCounter = offer({
    kind: 'seller_counter',
    minPaise: null,
    maxPaise: null,
    pricePaise: 1_450_000,
  });

  it('buyer: counters back with a new range (one more proposal)', async () => {
    const { service, repository } = setup({
      negotiation: negotiation({ status: 'awaiting_buyer', proposals: 1 }),
      current: sellerCounter,
    });
    await service.counter(BUYER, NEGOTIATION, { minPaise: 1_300_000, maxPaise: 1_350_000 }, KEY);
    expect(repository.insertOffer).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ kind: 'buyer_range', round: 2, status: 'pending' }),
    );
    expect(repository.updateNegotiation).toHaveBeenCalledWith(
      tx,
      NEGOTIATION,
      expect.objectContaining({ status: 'awaiting_seller', proposals: 2, closedAt: null }),
    );
  });

  it('buyer: a counter below the hidden minimum is declined at once', async () => {
    const { service, repository } = setup({
      negotiation: negotiation({ status: 'awaiting_buyer', proposals: 1 }),
      current: sellerCounter,
    });
    await service.counter(BUYER, NEGOTIATION, { minPaise: 1_000_000, maxPaise: 1_100_000 }, KEY);
    expect(repository.updateNegotiation).toHaveBeenCalledWith(
      tx,
      NEGOTIATION,
      expect.objectContaining({
        status: 'declined',
        declineReason: 'below_minimum',
        proposals: 2,
        expiresAt: null,
        closedAt: NOW,
      }),
    );
    expect(repository.insertSystemMessage).toHaveBeenCalledWith(tx, CONVERSATION, {
      code: 'offer.declined',
      params: {},
    });
  });

  it('buyer: no counter after the last proposal', async () => {
    const { service, repository } = setup({
      negotiation: negotiation({ status: 'awaiting_buyer', proposals: 3 }),
      current: sellerCounter,
    });
    expect(
      await rejection(
        service.counter(BUYER, NEGOTIATION, { minPaise: 1_300_000, maxPaise: 1_350_000 }, KEY),
      ),
    ).toEqual({ status: 409, message: OfferErrorCode.MaxRounds });
    expect(repository.insertOffer).not.toHaveBeenCalled();
  });

  it('refuses the other side’s form', async () => {
    const { service } = setup();
    await expect(
      service.counter(SELLER, NEGOTIATION, { minPaise: 1_300_000, maxPaise: 1_350_000 }, KEY),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('OffersService.decline / withdraw', () => {
  it('seller declines: declined by the seller, notice in the chat', async () => {
    const { service, repository } = setup();
    await service.decline(SELLER, NEGOTIATION, KEY);
    expect(repository.updateNegotiation).toHaveBeenCalledWith(tx, NEGOTIATION, {
      status: 'declined',
      declineReason: 'by_seller',
      expiresAt: null,
      closedAt: NOW,
    });
    expect(repository.insertSystemMessage).toHaveBeenCalledWith(tx, CONVERSATION, {
      code: 'offer.declined',
      params: {},
    });
  });

  it('buyer withdraws; the wrong side is not allowed', async () => {
    const { service, repository } = setup();
    await service.withdraw(BUYER, NEGOTIATION, KEY);
    expect(repository.updateOffer).toHaveBeenCalledWith(tx, OFFER, {
      status: 'withdrawn',
      respondedAt: NOW,
    });
    expect(await rejection(setup().service.withdraw(SELLER, NEGOTIATION, KEY))).toEqual({
      status: 403,
      message: OfferErrorCode.NotAllowed,
    });
    expect(await rejection(setup().service.decline(BUYER, NEGOTIATION, KEY))).toEqual({
      status: 403,
      message: OfferErrorCode.NotAllowed,
    });
  });
});

describe('OffersService.offerState', () => {
  it('reports the floor, the cap and why a buyer cannot start', async () => {
    const { service } = setup({ history: { lastEndedAt: new Date(Date.now() - 3600_000) } });
    const state = await service.offerState(BUYER, LISTING);
    expect(state).toMatchObject({
      canStart: false,
      reason: OfferErrorCode.Cooldown,
      minOfferPaise: 600_000,
      askingPaise: 1_500_000,
      minOfferPercent: 40,
      maxProposals: 3,
      reservedForYou: false,
      isReserved: false,
    });
    expect(state.retryAt).not.toBeNull();
    expect(JSON.stringify(state)).not.toContain('1200000');
  });
});

import type * as DbModule from '@bholtav/db';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { OrderRow, Reservation, SellerPayoutAccount, Tx } from '@bholtav/db';
import { type MarketplaceSettings, OrderErrorCode, type OrderSettings } from '@bholtav/validation';
import type { Env } from '../config/env.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import type { OfferListing } from '../offers/offers.repository.js';
import type { CheckoutTokens } from './checkout-tokens.js';
import { OrderEffects, type OrderLifecycle } from './order-lifecycle.service.js';
import type { OrderPaymentsService } from './order-payments.service.js';
import type { ReviewsService } from '../reviews/reviews.service.js';
import type { BlocksService } from '../moderation/blocks.service.js';
import { OrdersService } from './orders.service.js';

vi.mock('@bholtav/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  enqueueOfferEvent: vi.fn().mockResolvedValue('event-id'),
  enqueueListingEvent: vi.fn().mockResolvedValue('event-id'),
}));

const BUYER = '0193f1a2-0000-7000-8000-000000000b01';
const OTHER_BUYER = '0193f1a2-0000-7000-8000-000000000b02';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const CONVERSATION = '0193f1a2-0000-7000-8000-0000000000c1';
const NEGOTIATION = '0193f1a2-0000-7000-8000-0000000000f0';
const RESERVATION = '0193f1a2-0000-7000-8000-0000000000e1';
const ORDER = '0193f1a2-0000-7000-8000-0000000000d1';
const KEY = '5b0c1d0e-1111-4222-8333-944455556666';
const tx = {} as unknown as Tx;
const NOW = new Date('2026-12-23T10:00:00.000Z');
const HOUR = 3_600_000;

const marketSettings = { reservationHours: 24, maxBuyerProposals: 3 } as MarketplaceSettings;
const orderSettings: OrderSettings = {
  buyerProtectionFeeBps: 200,
  escrowAutoReleaseHours: 48,
  handoverDays: 7,
  meetupConfirmHours: 72,
  meetupDays: 7,
};

const activeListing: OfferListing = {
  id: LISTING,
  sellerId: SELLER,
  status: 'active',
  pricePaise: 1_500_000,
  minPricePaise: 1_200_000,
  openToOffers: true,
  sellerStatus: 'active',
};

function reservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: RESERVATION,
    listingId: LISTING,
    buyerId: BUYER,
    negotiationId: null,
    source: 'buy_now',
    pricePaise: 1_500_000,
    status: 'active',
    cancelledBy: null,
    createdAt: NOW,
    expiresAt: new Date(NOW.getTime() + 24 * HOUR),
    endedAt: null,
    ...overrides,
  };
}

interface State {
  listing?: OfferListing;
  reservation?: Reservation;
  payout?: Partial<SellerPayoutAccount>;
  gateway?: boolean;
}

function setup(state: State = {}) {
  const inserted: Partial<OrderRow>[] = [];
  const orders = {
    primary: {},
    findPayoutAccount: vi.fn().mockResolvedValue(state.payout),
    findOpenOrderOfListing: vi.fn().mockResolvedValue(undefined),
    insertOrder: vi.fn((_tx: Tx, values: Partial<OrderRow>) => {
      inserted.push(values);
      return Promise.resolve({ ...values, id: ORDER } as OrderRow);
    }),
    updateOrder: vi.fn((_tx: Tx, id: string, values: Partial<OrderRow>) =>
      Promise.resolve({ ...inserted.at(-1), ...values, id } as OrderRow),
    ),
    findOrder: vi.fn(() =>
      Promise.resolve({
        ...inserted.at(-1),
        id: ORDER,
        createdAt: NOW,
        updatedAt: NOW,
        paidAt: null,
        handoverDeadlineAt: null,
        handedOverAt: null,
        releaseAt: null,
        releasedAt: null,
        buyerConfirmedAt: null,
        sellerMarkedCompletedAt: null,
        buyerMarkedCompletedAt: null,
        autoCompleteAt: null,
        completedAt: null,
        refundedAt: null,
        cancelledAt: null,
        cancelReason: null,
        refundStatus: null,
        paymentDeadlineAt: inserted.at(-1)?.paymentDeadlineAt ?? null,
        meetupDeadlineAt: inserted.at(-1)?.meetupDeadlineAt ?? null,
      } as OrderRow),
    ),
    listingSummaries: vi.fn().mockResolvedValue(new Map()),
    members: vi.fn().mockResolvedValue(new Map()),
    latestTickets: vi.fn().mockResolvedValue(new Map()),
  };
  const offers = {
    lockListing: vi.fn().mockResolvedValue(state.listing ?? activeListing),
    findActiveReservation: vi.fn().mockResolvedValue(state.reservation),
    findOpenNegotiation: vi.fn().mockResolvedValue(undefined),
    lockNegotiation: vi.fn().mockResolvedValue(undefined),
    lockActiveReservation: vi.fn().mockResolvedValue(state.reservation),
    clock: vi.fn().mockResolvedValue(NOW),
    insertReservation: vi.fn((_tx: Tx, values: Partial<Reservation>) =>
      Promise.resolve(reservation({ ...values, id: RESERVATION })),
    ),
    setListingStatus: vi.fn().mockResolvedValue(undefined),
    lockOrCreateConversation: vi.fn().mockResolvedValue({ id: CONVERSATION }),
    markDealAccepted: vi.fn().mockResolvedValue(undefined),
    extendReservation: vi.fn().mockResolvedValue(undefined),
  };
  const lifecycle = {
    orders,
    offers,
    run: vi.fn(async (input: { work: (t: Tx, e: OrderEffects) => Promise<unknown> }) => ({
      value: await input.work(tx, new OrderEffects()),
      replay: false,
    })),
    notice: vi.fn(),
    event: vi.fn().mockResolvedValue(undefined),
    logPayment: vi.fn().mockResolvedValue(undefined),
  };
  const gatewayOn = state.gateway ?? true;
  // Razorpay answers with the amount it was asked for (the service checks it matches).
  const createOrder = vi.fn((input: { amountPaise: number }) =>
    Promise.resolve({
      id: 'order_TEST123456',
      amount: input.amountPaise,
      currency: 'INR',
      status: 'created',
    }),
  );
  const payments = {
    configured: gatewayOn,
    requireGateway: vi.fn(() => {
      if (!gatewayOn) throw new ServiceUnavailableException(OrderErrorCode.PaymentsUnavailable);
      return { createOrder };
    }),
    call: vi.fn((operation: (gateway: { createOrder: typeof createOrder }) => Promise<unknown>) =>
      operation({ createOrder }),
    ),
  };
  const settings = {
    inTransaction: vi.fn().mockResolvedValue(marketSettings),
    orderSettingsInTransaction: vi.fn().mockResolvedValue(orderSettings),
    orderSettings: vi.fn().mockResolvedValue(orderSettings),
  };
  const service = new OrdersService(
    lifecycle as unknown as OrderLifecycle,
    payments as unknown as OrderPaymentsService,
    settings as unknown as MarketplaceSettingsService,
    {} as unknown as CheckoutTokens,
    { orderReviewStates: vi.fn().mockResolvedValue(new Map()) } as unknown as ReviewsService,
    { MEDIA_PUBLIC_BASE_URL: 'http://cdn.test' } as unknown as Env,
    { assertCanContact: vi.fn().mockResolvedValue(undefined) } as unknown as BlocksService,
  );
  return { service, orders, offers, lifecycle, inserted, createOrder };
}

const activatedPayout: Partial<SellerPayoutAccount> = {
  status: 'activated',
  securePayEnabled: true,
  razorpayAccountId: 'acc_TEST123',
};

describe('OrdersService.create', () => {
  it('Buy now on an active listing reserves it for the buyer at the asking price', async () => {
    const { service, offers, inserted } = setup();
    const order = await service.create(
      BUYER,
      { listingId: LISTING, method: 'meet_in_person' },
      KEY,
    );

    expect(offers.insertReservation).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ source: 'buy_now', negotiationId: null, pricePaise: 1_500_000 }),
    );
    expect(offers.setListingStatus).toHaveBeenCalledWith(tx, LISTING, 'reserved');
    expect(inserted[0]).toMatchObject({
      source: 'buy_now',
      status: 'awaiting_meetup',
      pricePaise: 1_500_000,
      buyerFeePaise: 0,
      totalPaise: 1_500_000,
    });
    // The reservation lasts until the meetup deadline (7 days).
    expect(offers.extendReservation).toHaveBeenCalledWith(
      tx,
      RESERVATION,
      new Date(NOW.getTime() + 7 * 24 * HOUR),
    );
    expect(order.allowedActions).toEqual(['cancel', 'mark_completed']);
  });

  it('completes the purchase of the caller’s reservation at the agreed price', async () => {
    const reserved = reservation({
      negotiationId: NEGOTIATION,
      source: 'offer',
      pricePaise: 1_300_000,
    });
    const { service, offers, inserted, createOrder } = setup({
      listing: { ...activeListing, status: 'reserved' },
      reservation: reserved,
      payout: activatedPayout,
    });
    await service.create(BUYER, { listingId: LISTING, method: 'secure_pay' }, KEY);

    expect(offers.insertReservation).not.toHaveBeenCalled();
    expect(inserted[0]).toMatchObject({
      source: 'offer',
      negotiationId: NEGOTIATION,
      status: 'awaiting_payment',
      pricePaise: 1_300_000,
      buyerFeePaise: 26_000,
      totalPaise: 1_326_000,
      paymentDeadlineAt: reserved.expiresAt,
    });
    expect(createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        amountPaise: 1_326_000,
        receipt: ORDER,
        transfers: [
          expect.objectContaining({ account: 'acc_TEST123', amountPaise: 1_300_000, onHold: true }),
        ],
      }),
    );
  });

  it('refuses a listing reserved for another buyer', async () => {
    const { service } = setup({
      listing: { ...activeListing, status: 'reserved' },
      reservation: reservation({ buyerId: OTHER_BUYER }),
    });
    await expect(
      service.create(BUYER, { listingId: LISTING, method: 'meet_in_person' }, KEY),
    ).rejects.toThrow(new ConflictException(OrderErrorCode.ListingReserved));
  });

  it('refuses Secure Pay when the seller has not activated it, or Razorpay is not configured', async () => {
    const notActivated = setup({ payout: { ...activatedPayout, status: 'under_review' } });
    await expect(
      notActivated.service.create(BUYER, { listingId: LISTING, method: 'secure_pay' }, KEY),
    ).rejects.toThrow(new ConflictException(OrderErrorCode.SecurePayUnavailable));
    expect(notActivated.orders.insertOrder).not.toHaveBeenCalled();

    const noKeys = setup({ payout: activatedPayout, gateway: false });
    await expect(
      noKeys.service.create(BUYER, { listingId: LISTING, method: 'secure_pay' }, KEY),
    ).rejects.toThrow(new ServiceUnavailableException(OrderErrorCode.PaymentsUnavailable));
  });
});

// Integration test: needs the PostgreSQL and Redis from docker-compose.yml.
import { randomUUID } from 'node:crypto';
import {
  and,
  conversations,
  eq,
  type Listing,
  listings,
  marketplaceSettings,
  messages,
  negotiations,
  offers,
  outboxEvents,
  reservations,
} from '@bholtav/db';
import {
  type AuthSession,
  type ChatMessage,
  ChatErrorCode,
  type ListingOfferState,
  type MarketplaceSettings,
  type MessagesPage,
  type NegotiationsPage,
  type NegotiationView,
  OfferErrorCode,
  socketIoRedisKey,
} from '@bholtav/validation';
import type { LightMyRequestResponse } from 'fastify';
import { Redis } from 'ioredis';
import { authHeader, MeHarness } from './support/me-harness.js';

const harness = new MeHarness('offers-test', '83500');
/** Receives what the API publishes for the realtime service. */
let subscriber: Redis;
const published: Buffer[] = [];

/** Asking price of every test listing (₹15,000) and the hidden minimum when one is set. */
const ASKING = 1_500_000;
const HIDDEN_MINIMUM = 1_200_000;

beforeAll(async () => {
  await harness.start();
  subscriber = new Redis(harness.env.REDIS_URL);
  subscriber.on('pmessageBuffer', (_pattern: Buffer, _channel: Buffer, payload: Buffer) => {
    published.push(payload);
  });
  await subscriber.psubscribe(`${socketIoRedisKey(harness.env.REDIS_KEY_PREFIX)}#*`);
});

afterAll(async () => {
  await subscriber.quit();
  await harness.stop();
});

// ---- Helpers ---------------------------------------------------------------------------------

function post(
  session: AuthSession,
  url: string,
  payload?: Record<string, unknown>,
  key: string | null = randomUUID(),
): Promise<LightMyRequestResponse> {
  return harness.app.inject({
    method: 'POST',
    url,
    headers: { ...authHeader(session), ...(key === null ? {} : { 'idempotency-key': key }) },
    ...(payload === undefined ? {} : { payload }),
  });
}

const startOffer = (
  session: AuthSession,
  listingId: string,
  payload: Record<string, unknown>,
  key?: string,
) => post(session, `/v1/listings/${listingId}/negotiations`, payload, key);

const act = (
  session: AuthSession,
  negotiationId: string,
  action: 'accept' | 'counter' | 'decline' | 'withdraw',
  payload?: Record<string, unknown>,
  key?: string,
) => post(session, `/v1/negotiations/${negotiationId}/${action}`, payload, key);

async function get<T>(session: AuthSession, url: string): Promise<T> {
  const response = await harness.app.inject({ method: 'GET', url, headers: authHeader(session) });
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

function expectError(response: LightMyRequestResponse, status: number, code: string): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ message: code });
}

/** A seller with a fresh live listing (₹15,000), optionally with the hidden minimum. */
async function market(options: { hiddenMinimum?: boolean } = {}): Promise<{
  seller: AuthSession;
  listing: Listing;
}> {
  const seller = await harness.signIn();
  const listing = await harness.listing(seller.user.id, { pricePaise: ASKING });
  if (options.hiddenMinimum === true) {
    await harness.setStatus(listing.id, { minPricePaise: HIDDEN_MINIMUM });
  }
  return { seller, listing };
}

async function started(
  buyer: AuthSession,
  listingId: string,
  range: { minPaise: number; maxPaise: number; message?: string } = {
    minPaise: 1_250_000,
    maxPaise: 1_300_000,
  },
): Promise<NegotiationView> {
  const response = await startOffer(buyer, listingId, range);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<NegotiationView>();
}

async function listingStatus(id: string): Promise<Listing['status'] | undefined> {
  const [row] = await harness.db.primary
    .select({ status: listings.status })
    .from(listings)
    .where(eq(listings.id, id));
  return row?.status;
}

async function activeReservations(listingId: string) {
  return harness.db.primary
    .select()
    .from(reservations)
    .where(and(eq(reservations.listingId, listingId), eq(reservations.status, 'active')));
}

async function chatMessages(session: AuthSession, conversationId: string): Promise<ChatMessage[]> {
  const page = await get<MessagesPage>(session, `/v1/conversations/${conversationId}/messages`);
  return page.items;
}

async function waitForPublished(predicate: (payload: Buffer) => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (published.some(predicate)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('nothing published');
}

async function setSettings(
  values: Partial<typeof marketplaceSettings.$inferInsert>,
): Promise<void> {
  await harness.db.primary.update(marketplaceSettings).set(values);
}

/** Moves the pending offer's deadline into the past, as if the expiry job had not run yet. */
async function backdate(negotiationId: string): Promise<void> {
  const past = new Date(Date.now() - 60_000);
  await harness.db.primary
    .update(negotiations)
    .set({ expiresAt: past })
    .where(eq(negotiations.id, negotiationId));
  await harness.db.primary
    .update(offers)
    .set({ expiresAt: past })
    .where(and(eq(offers.negotiationId, negotiationId), eq(offers.status, 'pending')));
}

// ---- Tests -----------------------------------------------------------------------------------

describe('GET /v1/settings/marketplace', () => {
  it('is public and returns the stored defaults', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/v1/settings/marketplace' });
    expect(response.statusCode).toBe(200);
    expect(response.json<MarketplaceSettings>()).toEqual({
      minOfferPercent: 40,
      maxBuyerProposals: 3,
      offerExpiryHours: 24,
      reservationHours: 24,
      negotiationCooldownHours: 6,
      maxNegotiationsPerWindow: 2,
      negotiationWindowDays: 7,
    });
  });
});

describe('starting a negotiation', () => {
  it('needs a signed-in user', async () => {
    const { listing } = await market();
    const response = await harness.app.inject({
      method: 'POST',
      url: `/v1/listings/${listing.id}/negotiations`,
      headers: { 'idempotency-key': randomUUID() },
      payload: { minPaise: 1_000_000, maxPaise: 1_100_000 },
    });
    expect(response.statusCode).toBe(401);
  });

  it('opens a negotiation with a live offer card for both members', async () => {
    const { seller, listing } = await market({ hiddenMinimum: true });
    const buyer = await harness.signIn();
    const state = await get<ListingOfferState>(buyer, `/v1/listings/${listing.id}/offer-state`);
    expect(state).toMatchObject({
      canStart: true,
      reason: null,
      minOfferPaise: 600_000,
      askingPaise: ASKING,
      minOfferPercent: 40,
      maxProposals: 3,
      openNegotiation: null,
      reservedForYou: false,
      isReserved: false,
    });

    const negotiation = await started(buyer, listing.id, {
      minPaise: 1_250_000,
      maxPaise: 1_300_000,
      message: 'Can pick up this weekend',
    });
    expect(negotiation).toMatchObject({
      listingId: listing.id,
      role: 'buyer',
      status: 'awaiting_seller',
      proposals: 1,
      maxProposals: 3,
      isBackup: false,
      allowedActions: ['withdraw'],
      offers: [
        {
          round: 1,
          kind: 'buyer_range',
          minPaise: 1_250_000,
          maxPaise: 1_300_000,
          status: 'pending',
        },
      ],
    });
    const sellerView = await get<NegotiationView>(seller, `/v1/negotiations/${negotiation.id}`);
    expect(sellerView).toMatchObject({
      role: 'seller',
      allowedActions: ['accept', 'counter', 'decline'],
    });

    // The card in the chat, live and per viewer.
    const [sellerCard] = await chatMessages(seller, negotiation.conversationId);
    expect(sellerCard).toMatchObject({
      type: 'offer',
      senderId: buyer.user.id,
      offer: {
        negotiationId: negotiation.id,
        round: 1,
        maxRounds: 3,
        kind: 'buyer_range',
        minPaise: 1_250_000,
        maxPaise: 1_300_000,
        message: 'Can pick up this weekend',
        status: 'pending',
        negotiationStatus: 'awaiting_seller',
        allowedActions: ['accept', 'counter', 'decline'],
      },
    });
    const [buyerCard] = await chatMessages(buyer, negotiation.conversationId);
    expect(buyerCard?.offer?.allowedActions).toEqual(['withdraw']);

    const after = await get<ListingOfferState>(buyer, `/v1/listings/${listing.id}/offer-state`);
    expect(after).toMatchObject({ canStart: false, reason: OfferErrorCode.AlreadyNegotiating });
    expect(after.openNegotiation?.id).toBe(negotiation.id);

    await waitForPublished(
      (payload) =>
        payload.includes('offer:updated') &&
        payload.includes(negotiation.id) &&
        payload.includes(`user:${seller.user.id}`),
    );
    for (const body of [
      JSON.stringify(negotiation),
      JSON.stringify(sellerView),
      JSON.stringify(after),
    ]) {
      expect(body).not.toMatch(/minPrice|hidden|1200000|location|phone/i);
    }

    const [event] = await harness.db.primary
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.eventType, 'offer.negotiation_started'),
          eq(outboxEvents.aggregateId, negotiation.id),
        ),
      );
    expect(event?.payload).toMatchObject({
      negotiationId: negotiation.id,
      status: 'awaiting_seller',
    });
  });

  it('applies the range rules: 40% floor, maximum ≤ asking price, minimum ≤ maximum', async () => {
    const { listing } = await market();
    const buyer = await harness.signIn();
    expectError(
      await startOffer(buyer, listing.id, { minPaise: 599_900, maxPaise: 1_000_000 }),
      400,
      OfferErrorCode.RangeBelowMinimum,
    );
    expectError(
      await startOffer(buyer, listing.id, { minPaise: 1_000_000, maxPaise: 1_500_100 }),
      400,
      OfferErrorCode.RangeAboveAsking,
    );
    const inverted = await startOffer(buyer, listing.id, {
      minPaise: 1_100_000,
      maxPaise: 1_000_000,
    });
    expect(inverted.statusCode).toBe(400);
    const noKey = await post(
      buyer,
      `/v1/listings/${listing.id}/negotiations`,
      { minPaise: 1_000_000, maxPaise: 1_100_000 },
      null,
    );
    expect(noKey.statusCode).toBe(400);
    // The lowest minimum is exactly 40% of the asking price.
    expect(
      (await startOffer(buyer, listing.id, { minPaise: 600_000, maxPaise: 1_000_000 })).statusCode,
    ).toBe(201);
  });

  it('refuses contact details in the note before a deal', async () => {
    const { listing } = await market();
    const buyer = await harness.signIn();
    expectError(
      await startOffer(buyer, listing.id, {
        minPaise: 1_000_000,
        maxPaise: 1_100_000,
        message: 'Call me on 98765 43210',
      }),
      400,
      ChatErrorCode.ContactDetailsBlocked,
    );
    const rows = await harness.db.primary
      .select()
      .from(negotiations)
      .where(eq(negotiations.listingId, listing.id));
    expect(rows).toEqual([]);
  });

  it('declines at once below the hidden minimum, without revealing it', async () => {
    const { seller, listing } = await market({ hiddenMinimum: true });
    const buyer = await harness.signIn();
    const response = await startOffer(buyer, listing.id, {
      minPaise: 1_000_000,
      maxPaise: 1_100_000,
    });
    expect(response.statusCode, response.body).toBe(201);
    const negotiation = response.json<NegotiationView>();
    expect(negotiation).toMatchObject({
      status: 'declined',
      closedReason: 'declined',
      declinedAutomatically: false,
      allowedActions: [],
      offers: [{ status: 'declined' }],
    });
    expect(response.body).not.toMatch(/below|minimum|1200000/i);

    const sellerView = await get<NegotiationView>(seller, `/v1/negotiations/${negotiation.id}`);
    expect(sellerView).toMatchObject({ closedReason: 'declined', declinedAutomatically: true });

    // The buyer's chat looks exactly like a manual decline.
    const buyerChat = await chatMessages(buyer, negotiation.conversationId);
    expect(buyerChat.map((message) => message.system?.code ?? message.offer?.status)).toEqual([
      'offer.declined',
      'declined',
    ]);
    expect(
      buyerChat.find((message) => message.type === 'offer')?.offer?.declinedAutomatically,
    ).toBe(false);
    expect(JSON.stringify(buyerChat)).not.toMatch(/below|1200000/i);
  });

  it('refuses own, sold and missing listings, and answers 404 to non-members', async () => {
    const { seller, listing } = await market();
    expectError(
      await startOffer(seller, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      409,
      OfferErrorCode.OwnListing,
    );
    const buyer = await harness.signIn();
    const sold = await harness.listing(seller.user.id, { status: 'sold' });
    expectError(
      await startOffer(buyer, sold.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      409,
      OfferErrorCode.ListingUnavailable,
    );
    const archived = await harness.listing(seller.user.id, { status: 'archived' });
    expectError(
      await startOffer(buyer, archived.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      404,
      OfferErrorCode.NotFound,
    );

    const negotiation = await started(buyer, listing.id);
    const stranger = await harness.signIn();
    const hidden = await harness.app.inject({
      method: 'GET',
      url: `/v1/negotiations/${negotiation.id}`,
      headers: authHeader(stranger),
    });
    expectError(hidden, 404, OfferErrorCode.NotFound);
    expectError(await act(stranger, negotiation.id, 'decline'), 404, OfferErrorCode.NotFound);
  });

  it('is idempotent per Idempotency-Key', async () => {
    const { listing } = await market();
    const buyer = await harness.signIn();
    const key = randomUUID();
    const range = { minPaise: 1_000_000, maxPaise: 1_100_000 };
    const first = await startOffer(buyer, listing.id, range, key);
    const second = await startOffer(buyer, listing.id, range, key);
    expect(first.statusCode, first.body).toBe(201);
    expect(second.statusCode, second.body).toBe(201);
    expect(second.json<NegotiationView>().id).toBe(first.json<NegotiationView>().id);
    const rows = await harness.db.primary
      .select()
      .from(negotiations)
      .where(eq(negotiations.listingId, listing.id));
    expect(rows).toHaveLength(1);
    const cards = await harness.db.primary
      .select()
      .from(messages)
      .where(eq(messages.conversationId, first.json<NegotiationView>().conversationId));
    expect(cards).toHaveLength(1);
    const reused = await startOffer(buyer, listing.id, { ...range, maxPaise: 1_200_000 }, key);
    expect(reused.statusCode).toBe(422);
  });
});

describe('replies', () => {
  it('seller accepts a price inside the range: reserved for the buyer, contact sharing allowed', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const negotiation = await started(buyer, listing.id);
    expectError(
      await act(seller, negotiation.id, 'accept', { pricePaise: 1_350_000 }),
      400,
      OfferErrorCode.AcceptPriceOutOfRange,
    );
    expect((await act(seller, negotiation.id, 'accept', {})).statusCode).toBe(400);

    const accepted = await act(seller, negotiation.id, 'accept', { pricePaise: 1_280_000 });
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json<NegotiationView>()).toMatchObject({
      role: 'seller',
      status: 'accepted',
      agreedPricePaise: 1_280_000,
      reservation: { status: 'active' },
      allowedActions: [],
    });
    expect(await listingStatus(listing.id)).toBe('reserved');
    const [reservation] = await activeReservations(listing.id);
    expect(reservation).toMatchObject({ buyerId: buyer.user.id, pricePaise: 1_280_000 });
    const reservedHours =
      ((reservation?.expiresAt.getTime() ?? 0) - (reservation?.createdAt.getTime() ?? 0)) /
      3600_000;
    expect(reservedHours).toBeCloseTo(24, 1);

    const [conversation] = await harness.db.primary
      .select()
      .from(conversations)
      .where(eq(conversations.id, negotiation.conversationId));
    expect(conversation?.dealAcceptedAt).not.toBeNull();
    const phone = await post(buyer, `/v1/conversations/${negotiation.conversationId}/messages`, {
      type: 'text',
      text: 'Call me: 9876543210',
    });
    expect(phone.statusCode, phone.body).toBe(201);

    const state = await get<ListingOfferState>(buyer, `/v1/listings/${listing.id}/offer-state`);
    expect(state).toMatchObject({
      reservedForYou: true,
      isReserved: true,
      canStart: false,
      reason: OfferErrorCode.NotAllowed,
    });
    expect(state.reservationExpiresAt).not.toBeNull();
  });

  it('counter, counter back, up to 3 proposals, then the buyer accepts the counter', async () => {
    const { seller, listing } = await market({ hiddenMinimum: true });
    const buyer = await harness.signIn();
    const negotiation = await started(buyer, listing.id, {
      minPaise: 1_200_000,
      maxPaise: 1_250_000,
    });

    expectError(
      await act(seller, negotiation.id, 'counter', { pricePaise: 1_250_000 }),
      400,
      OfferErrorCode.CounterOutOfRange,
    );
    expectError(
      await act(buyer, negotiation.id, 'counter', { minPaise: 1_300_000, maxPaise: 1_350_000 }),
      409,
      OfferErrorCode.InvalidState,
    );
    let response = await act(seller, negotiation.id, 'counter', { pricePaise: 1_450_000 });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<NegotiationView>()).toMatchObject({
      status: 'awaiting_buyer',
      proposals: 1,
    });
    expect(
      (await get<NegotiationView>(buyer, `/v1/negotiations/${negotiation.id}`)).allowedActions,
    ).toEqual(['accept', 'counter', 'withdraw']);

    response = await act(buyer, negotiation.id, 'counter', {
      minPaise: 1_300_000,
      maxPaise: 1_350_000,
    });
    expect(response.json<NegotiationView>()).toMatchObject({
      status: 'awaiting_seller',
      proposals: 2,
    });
    response = await act(seller, negotiation.id, 'counter', { pricePaise: 1_420_000 });
    expect(response.statusCode).toBe(200);
    response = await act(buyer, negotiation.id, 'counter', {
      minPaise: 1_350_000,
      maxPaise: 1_380_000,
    });
    expect(response.json<NegotiationView>()).toMatchObject({
      status: 'awaiting_seller',
      proposals: 3,
    });
    response = await act(seller, negotiation.id, 'counter', { pricePaise: 1_400_000 });
    expect(response.statusCode).toBe(200);

    const last = await get<NegotiationView>(buyer, `/v1/negotiations/${negotiation.id}`);
    expect(last.allowedActions).toEqual(['accept', 'withdraw']);
    expectError(
      await act(buyer, negotiation.id, 'counter', { minPaise: 1_380_000, maxPaise: 1_390_000 }),
      409,
      OfferErrorCode.MaxRounds,
    );

    response = await act(buyer, negotiation.id, 'accept', {});
    expect(response.statusCode, response.body).toBe(200);
    const accepted = response.json<NegotiationView>();
    expect(accepted).toMatchObject({ status: 'accepted', agreedPricePaise: 1_400_000 });
    expect(
      accepted.offers.map((offer) => `${offer.kind}:${String(offer.round)}:${offer.status}`),
    ).toEqual([
      'buyer_range:1:countered',
      'seller_counter:1:countered',
      'buyer_range:2:countered',
      'seller_counter:2:countered',
      'buyer_range:3:countered',
      'seller_counter:3:accepted',
    ]);
    const chat = await chatMessages(seller, negotiation.conversationId);
    expect(chat.filter((message) => message.type === 'offer')).toHaveLength(6);
    expect(chat[0]?.system?.code).toBe('offer.accepted');
  });

  it('a buyer counter below the hidden minimum is declined at once', async () => {
    const { seller, listing } = await market({ hiddenMinimum: true });
    const buyer = await harness.signIn();
    // The buyer's own amounts must differ from the hidden minimum (the body is checked for it).
    const negotiation = await started(buyer, listing.id, {
      minPaise: 1_210_000,
      maxPaise: 1_250_000,
    });
    await act(seller, negotiation.id, 'counter', { pricePaise: 1_450_000 });
    const response = await act(buyer, negotiation.id, 'counter', {
      minPaise: 1_000_000,
      maxPaise: 1_150_000,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<NegotiationView>()).toMatchObject({
      status: 'declined',
      closedReason: 'declined',
      declinedAutomatically: false,
      proposals: 2,
    });
    expect(response.body).not.toMatch(/below|1200000/i);
  });

  it('seller declines; the buyer must wait for the cooldown', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const negotiation = await started(buyer, listing.id);
    expectError(await act(buyer, negotiation.id, 'decline'), 403, OfferErrorCode.NotAllowed);
    const declined = await act(seller, negotiation.id, 'decline');
    expect(declined.statusCode, declined.body).toBe(200);
    expect(declined.json<NegotiationView>()).toMatchObject({
      status: 'declined',
      closedReason: 'declined',
      declinedAutomatically: false,
    });
    expectError(await act(seller, negotiation.id, 'decline'), 409, OfferErrorCode.InvalidState);

    expectError(
      await startOffer(buyer, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      409,
      OfferErrorCode.Cooldown,
    );
    const state = await get<ListingOfferState>(buyer, `/v1/listings/${listing.id}/offer-state`);
    expect(state.reason).toBe(OfferErrorCode.Cooldown);
    const closedAt = Date.parse(declined.json<NegotiationView>().closedAt ?? '');
    expect(Date.parse(state.retryAt ?? '') - closedAt).toBeCloseTo(6 * 3600_000, -3);
  });

  it('buyer withdraws; at most 2 negotiations per listing in 7 days', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    await setSettings({ negotiationCooldownHours: 0 });
    try {
      for (let round = 0; round < 2; round += 1) {
        const negotiation = await started(buyer, listing.id);
        expectError(await act(seller, negotiation.id, 'withdraw'), 403, OfferErrorCode.NotAllowed);
        const withdrawn = await act(buyer, negotiation.id, 'withdraw');
        expect(withdrawn.json<NegotiationView>().status).toBe('withdrawn');
        const chat = await chatMessages(seller, negotiation.conversationId);
        expect(chat[0]?.system?.code).toBe('offer.withdrawn');
      }
      expectError(
        await startOffer(buyer, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
        409,
        OfferErrorCode.LimitReached,
      );
    } finally {
      await setSettings({ negotiationCooldownHours: 6 });
    }
  });

  it('refuses to accept an expired offer (expiry job not run yet) and changes nothing', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const negotiation = await started(buyer, listing.id);
    await backdate(negotiation.id);
    expectError(
      await act(seller, negotiation.id, 'accept', { pricePaise: 1_280_000 }),
      409,
      OfferErrorCode.Expired,
    );
    expectError(await act(buyer, negotiation.id, 'withdraw'), 409, OfferErrorCode.Expired);
    const view = await get<NegotiationView>(seller, `/v1/negotiations/${negotiation.id}`);
    expect(view).toMatchObject({ status: 'awaiting_seller', allowedActions: [] });
    expect(await listingStatus(listing.id)).toBe('active');
    expect(await activeReservations(listing.id)).toEqual([]);
  });
});

describe('reservations and backup offers', () => {
  it('backup offers while reserved; cancelling makes the listing active and notifies backups', async () => {
    const { seller, listing } = await market();
    const first = await harness.signIn();
    const backupBuyer = await harness.signIn();
    const deal = await started(first, listing.id);
    const acceptance = await act(seller, deal.id, 'accept', { pricePaise: 1_300_000 });
    expect(acceptance.statusCode, acceptance.body).toBe(200);
    const reservationId = acceptance.json<NegotiationView>().reservation?.id ?? '';
    expect(reservationId).not.toBe('');

    // The reserved buyer cannot start another negotiation.
    expectError(
      await startOffer(first, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      403,
      OfferErrorCode.NotAllowed,
    );

    const backup = await started(backupBuyer, listing.id, {
      minPaise: 1_350_000,
      maxPaise: 1_400_000,
    });
    expect(backup.isBackup).toBe(true);
    const backupState = await get<ListingOfferState>(
      backupBuyer,
      `/v1/listings/${listing.id}/offer-state`,
    );
    expect(backupState).toMatchObject({ isReserved: true, reservedForYou: false });
    const sellerView = await get<NegotiationView>(seller, `/v1/negotiations/${backup.id}`);
    expect(sellerView.allowedActions).toEqual(['counter', 'decline']);
    expectError(
      await act(seller, backup.id, 'accept', { pricePaise: 1_400_000 }),
      409,
      OfferErrorCode.ListingReserved,
    );
    expect((await act(seller, backup.id, 'counter', { pricePaise: 1_450_000 })).statusCode).toBe(
      200,
    );

    const stranger = await harness.signIn();
    expectError(
      await post(stranger, `/v1/reservations/${reservationId}/cancel`, {}),
      404,
      OfferErrorCode.ReservationNotFound,
    );
    const cancelled = await post(first, `/v1/reservations/${reservationId}/cancel`, {});
    expect(cancelled.statusCode, cancelled.body).toBe(204);
    expectError(
      await post(seller, `/v1/reservations/${reservationId}/cancel`, {}),
      404,
      OfferErrorCode.ReservationNotFound,
    );
    expect(await listingStatus(listing.id)).toBe('active');
    expect(await activeReservations(listing.id)).toEqual([]);

    const backupChat = await chatMessages(backupBuyer, backup.conversationId);
    expect(backupChat[0]?.system?.code).toBe('offer.listing_available');
    const dealChat = await chatMessages(first, deal.conversationId);
    expect(dealChat[0]?.system?.code).toBe('offer.reservation_cancelled');
    const backupNow = await get<NegotiationView>(backupBuyer, `/v1/negotiations/${backup.id}`);
    expect(backupNow.isBackup).toBe(false);
    await waitForPublished(
      (payload) =>
        payload.includes('offer:updated') &&
        payload.includes(backup.id) &&
        payload.includes(`user:${backupBuyer.user.id}`),
    );

    // The backup buyer can now accept the seller's counter.
    const accepted = await act(backupBuyer, backup.id, 'accept', {});
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(await listingStatus(listing.id)).toBe('reserved');
  });

  it('marking a reserved listing sold completes the reservation; no offers on a sold listing', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const deal = await started(buyer, listing.id);
    expect((await act(seller, deal.id, 'accept', { pricePaise: 1_300_000 })).statusCode).toBe(200);
    const sold = await post(seller, `/v1/listings/${listing.id}/mark-sold`, undefined, null);
    expect(sold.statusCode, sold.body).toBe(200);
    expect(await listingStatus(listing.id)).toBe('sold');
    const [reservation] = await harness.db.primary
      .select()
      .from(reservations)
      .where(eq(reservations.negotiationId, deal.id));
    expect(reservation?.status).toBe('completed');
    const latecomer = await harness.signIn();
    expectError(
      await startOffer(latecomer, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      409,
      OfferErrorCode.ListingUnavailable,
    );
  });
});

describe('GET /v1/me/negotiations', () => {
  it('lists by role and open state with cursor paging', async () => {
    const { seller } = await market();
    const buyers = [await harness.signIn(), await harness.signIn(), await harness.signIn()];
    const ids: string[] = [];
    for (const buyer of buyers) {
      const listing = await harness.listing(seller.user.id, { pricePaise: ASKING });
      ids.push((await started(buyer, listing.id)).id);
    }
    const first = await get<NegotiationsPage>(
      seller,
      '/v1/me/negotiations?role=seller&open=true&limit=2',
    );
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = await get<NegotiationsPage>(
      seller,
      `/v1/me/negotiations?role=seller&open=true&limit=2&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
    );
    const listed = [...first.items, ...second.items].map((item) => item.id);
    expect(listed.sort()).toEqual([...ids].sort());
    expect(second.nextCursor).toBeNull();
    const asBuyer = await get<NegotiationsPage>(seller, '/v1/me/negotiations?role=buyer');
    expect(asBuyer.items).toEqual([]);
  });
});

describe('race conditions (real concurrency: separate connections)', () => {
  it('two accepts of two negotiations of one listing at once: exactly one wins', async () => {
    const { seller, listing } = await market();
    const one = await started(await harness.signIn(), listing.id);
    const two = await started(await harness.signIn(), listing.id);
    const results = await Promise.all([
      act(seller, one.id, 'accept', { pricePaise: 1_300_000 }),
      act(seller, two.id, 'accept', { pricePaise: 1_300_000 }),
    ]);
    const statuses = results.map((response) => response.statusCode).sort();
    expect(statuses).toEqual([200, 409]);
    const loser = results.find((response) => response.statusCode === 409);
    expect(loser?.json()).toMatchObject({ message: OfferErrorCode.ListingReserved });
    expect(await activeReservations(listing.id)).toHaveLength(1);
    expect(await listingStatus(listing.id)).toBe('reserved');
  });

  it('seller accept and buyer withdraw at once: one consistent outcome', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const negotiation = await started(buyer, listing.id);
    const [accept, withdraw] = await Promise.all([
      act(seller, negotiation.id, 'accept', { pricePaise: 1_300_000 }),
      act(buyer, negotiation.id, 'withdraw'),
    ]);
    expect([accept.statusCode, withdraw.statusCode].sort()).toEqual([200, 409]);
    const [row] = await harness.db.primary
      .select()
      .from(negotiations)
      .where(eq(negotiations.id, negotiation.id));
    const reserved = await activeReservations(listing.id);
    if (accept.statusCode === 200) {
      expect(row?.status).toBe('accepted');
      expect(reserved).toHaveLength(1);
      expect(await listingStatus(listing.id)).toBe('reserved');
    } else {
      expect(row?.status).toBe('withdrawn');
      expect(reserved).toEqual([]);
      expect(await listingStatus(listing.id)).toBe('active');
    }
  });

  it('the same accept twice at once: one succeeds (same key: both get the same answer)', async () => {
    const { seller, listing } = await market();
    const negotiation = await started(await harness.signIn(), listing.id);
    const different = await Promise.all([
      act(seller, negotiation.id, 'accept', { pricePaise: 1_300_000 }),
      act(seller, negotiation.id, 'accept', { pricePaise: 1_300_000 }),
    ]);
    expect(different.map((response) => response.statusCode).sort()).toEqual([200, 409]);
    expect(different.find((response) => response.statusCode === 409)?.json()).toMatchObject({
      message: OfferErrorCode.InvalidState,
    });
    expect(await activeReservations(listing.id)).toHaveLength(1);

    const other = await market();
    const again = await started(await harness.signIn(), other.listing.id);
    const key = randomUUID();
    const same = await Promise.all([
      act(other.seller, again.id, 'accept', { pricePaise: 1_300_000 }, key),
      act(other.seller, again.id, 'accept', { pricePaise: 1_300_000 }, key),
    ]);
    expect(same.map((response) => response.statusCode)).toEqual([200, 200]);
    expect(await activeReservations(other.listing.id)).toHaveLength(1);
  });

  it('two first offers by the same buyer at once: one 201, one 409', async () => {
    const { listing } = await market();
    const buyer = await harness.signIn();
    const results = await Promise.all([
      startOffer(buyer, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      startOffer(buyer, listing.id, { minPaise: 1_050_000, maxPaise: 1_150_000 }),
    ]);
    expect(results.map((response) => response.statusCode).sort()).toEqual([201, 409]);
    expect(results.find((response) => response.statusCode === 409)?.json()).toMatchObject({
      message: OfferErrorCode.AlreadyNegotiating,
    });
    const rows = await harness.db.primary
      .select()
      .from(negotiations)
      .where(eq(negotiations.listingId, listing.id));
    expect(rows).toHaveLength(1);
  });

  it('an offer racing the listing being sold never leaves an open negotiation on a sold listing unnoticed', async () => {
    const { seller, listing } = await market();
    const buyer = await harness.signIn();
    const [offer, sold] = await Promise.all([
      startOffer(buyer, listing.id, { minPaise: 1_000_000, maxPaise: 1_100_000 }),
      post(seller, `/v1/listings/${listing.id}/mark-sold`, undefined, null),
    ]);
    expect(sold.statusCode, sold.body).toBe(200);
    if (offer.statusCode === 201) {
      // The offer committed first: the `listing.sold` event (worker) closes it.
      const [event] = await harness.db.primary
        .select()
        .from(outboxEvents)
        .where(
          and(eq(outboxEvents.eventType, 'listing.sold'), eq(outboxEvents.aggregateId, listing.id)),
        );
      expect(event).toBeDefined();
    } else {
      expectError(offer, 409, OfferErrorCode.ListingUnavailable);
    }
  });
});

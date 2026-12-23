// Integration test: needs the PostgreSQL from docker-compose.yml. Covers the bargaining jobs
// (Step 15): offer expiry, reservation expiry (listing back to active, backup buyers told), sold /
// deleted / expired listings ending their negotiations, idempotent re-runs, and sweeps racing a
// member's accept or each other (lock order listing → negotiation → reservation, SKIP LOCKED).
import {
  and,
  categories,
  conversations,
  type Database,
  eq,
  type Listing,
  listings,
  messages,
  type Negotiation,
  negotiations,
  type NewListing,
  type Offer,
  offers,
  outboxEvents,
  type Reservation,
  reservations,
  sql,
  type Tx,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  type ChatMessageEvent,
  negotiationSchema,
  type OfferUpdatedEvent,
} from '@bholtav/validation';
import type { ChatEmitter } from '../src/chat/chat-emitter.js';
import type { Env } from '../src/config/env.js';
import type { ListingCache } from '../src/listings/listing-cache.js';
import { MarketplaceSettingsService } from '../src/offers/marketplace-settings.service.js';
import { OfferExpiryService } from '../src/offers/offer-expiry.service.js';
import { OfferListingEventsService } from '../src/offers/offer-listing-events.service.js';
import { OfferNotifier } from '../src/offers/offer-notifier.service.js';
import { OffersRepository } from '../src/offers/offers.repository.js';
import { OrderLifecycleService } from '../src/orders/order-lifecycle.service.js';
import { OrdersRepository } from '../src/orders/orders.repository.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

const HOUR = 3_600_000;

let database: TestDatabase;
let db: Database;
let env: Env;
let sellerId: string;
let categoryId: string;
const chatMessages: { userIds: readonly string[]; event: ChatMessageEvent }[] = [];
const offerUpdates: { userId: string; event: OfferUpdatedEvent }[] = [];
const invalidated: string[] = [];

function services() {
  const recorder = {
    message: (userIds: readonly string[], event: ChatMessageEvent) => {
      chatMessages.push({ userIds, event });
    },
    offerUpdated: (userId: string, event: OfferUpdatedEvent) => {
      offerUpdates.push({ userId, event });
    },
  };
  const cache = {
    invalidate: (ids: readonly string[]) => {
      invalidated.push(...ids);
      return Promise.resolve();
    },
  };
  const repository = new OffersRepository(db);
  const settings = new MarketplaceSettingsService(db);
  const notifier = new OfferNotifier(repository, recorder as unknown as ChatEmitter);
  const lifecycle = new OrderLifecycleService(
    new OrdersRepository(db),
    repository,
    notifier,
    settings,
  );
  return {
    expiry: new OfferExpiryService(
      repository,
      settings,
      notifier,
      cache as unknown as ListingCache,
      lifecycle,
      env,
    ),
    listingEvents: new OfferListingEventsService(repository, settings, notifier, lifecycle, env),
  };
}

let phoneCounter = 0;
async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({ phone: `+9197000015${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-offers-test');
  // Small batches, so paging is exercised.
  env = testEnv({ DATABASE_URL: database.url, OFFER_EXPIRY_BATCH_SIZE: '2' });
  sellerId = await user();
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'offers-worker-test', name: { en: 'Test' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

beforeEach(() => {
  chatMessages.length = 0;
  offerUpdates.length = 0;
  invalidated.length = 0;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function setListing(id: string, values: Partial<NewListing>): Promise<Listing> {
  const [row] = await db.primary
    .update(listings)
    .set(values)
    .where(eq(listings.id, id))
    .returning();
  if (row === undefined) throw new Error('no listing');
  return row;
}

/** A complete listing moved to `active`, as moderation does. */
async function activeListing(): Promise<Listing> {
  const [listing] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Teak wood dining table',
      description: 'Six seater dining table, solid teak, a few light scratches on top.',
      condition: 'good',
      pricePaise: 1_500_000,
      minPricePaise: 1_000_000,
      location: { lat: 28.61394, lng: 77.20902 },
    })
    .returning();
  if (listing === undefined) throw new Error('no listing');
  const now = new Date();
  await setListing(listing.id, { status: 'pending_review', submittedAt: now });
  return setListing(listing.id, {
    status: 'active',
    publishedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 24 * HOUR),
  });
}

interface Started {
  readonly negotiation: Negotiation;
  readonly offer: Offer;
}

/** A negotiation awaiting the seller with its pending first offer, as the API leaves it. */
async function startNegotiation(listingId: string, buyerId?: string): Promise<Started> {
  const buyer = buyerId ?? (await user());
  const [conversation] = await db.primary
    .insert(conversations)
    .values({ listingId, buyerId: buyer, sellerId })
    .returning();
  if (conversation === undefined) throw new Error('no conversation');
  const expiresAt = new Date(Date.now() + 24 * HOUR);
  const [created] = await db.primary
    .insert(negotiations)
    .values({ listingId, buyerId: buyer, sellerId, conversationId: conversation.id, expiresAt })
    .returning();
  if (created === undefined) throw new Error('no negotiation');
  const [offer] = await db.primary
    .insert(offers)
    .values({
      negotiationId: created.id,
      round: 1,
      kind: 'buyer_range',
      minPaise: 1_000_000,
      maxPaise: 1_200_000,
      expiresAt,
    })
    .returning();
  if (offer === undefined) throw new Error('no offer');
  const [negotiation] = await db.primary
    .update(negotiations)
    .set({ currentOfferId: offer.id })
    .where(eq(negotiations.id, created.id))
    .returning();
  if (negotiation === undefined) throw new Error('no update');
  return { negotiation, offer };
}

/** Moves the pending offer's deadline into the past (the expiry job has not run yet). */
async function backdate(started: Started, ms = 60_000): Promise<void> {
  const past = sql`now() - ${`${String(ms)} milliseconds`}::interval`;
  await db.primary.update(offers).set({ expiresAt: past }).where(eq(offers.id, started.offer.id));
  await db.primary
    .update(negotiations)
    .set({ expiresAt: past })
    .where(eq(negotiations.id, started.negotiation.id));
}

/** What the API's accept does, in one transaction (the caller may hold it open). */
async function acceptInTx(tx: Tx, started: Started, reservationMs = 24 * HOUR): Promise<void> {
  const price = 1_100_000;
  await tx
    .update(offers)
    .set({ status: 'accepted', acceptedPricePaise: price, respondedAt: new Date() })
    .where(eq(offers.id, started.offer.id));
  await tx
    .update(negotiations)
    .set({ status: 'accepted', agreedPricePaise: price, expiresAt: null, closedAt: new Date() })
    .where(eq(negotiations.id, started.negotiation.id));
  await tx.insert(reservations).values({
    listingId: started.negotiation.listingId,
    buyerId: started.negotiation.buyerId,
    negotiationId: started.negotiation.id,
    pricePaise: price,
    expiresAt: new Date(Date.now() + reservationMs),
  });
  await tx
    .update(listings)
    .set({ status: 'reserved' })
    .where(eq(listings.id, started.negotiation.listingId));
  await tx
    .update(conversations)
    .set({ dealAcceptedAt: new Date() })
    .where(eq(conversations.id, started.negotiation.conversationId));
}

async function accept(started: Started, reservationMs?: number): Promise<void> {
  await db.primary.transaction((tx) => acceptInTx(tx, started, reservationMs));
}

async function negotiationOf(id: string): Promise<Negotiation> {
  const [row] = await db.primary.select().from(negotiations).where(eq(negotiations.id, id));
  if (row === undefined) throw new Error('gone');
  return row;
}

async function offerOf(id: string): Promise<Offer> {
  const [row] = await db.primary.select().from(offers).where(eq(offers.id, id));
  if (row === undefined) throw new Error('gone');
  return row;
}

async function reservationOf(negotiationId: string): Promise<Reservation> {
  const [row] = await db.primary
    .select()
    .from(reservations)
    .where(eq(reservations.negotiationId, negotiationId));
  if (row === undefined) throw new Error('no reservation');
  return row;
}

async function listingStatus(id: string): Promise<string> {
  const [row] = await db.primary
    .select({ status: listings.status })
    .from(listings)
    .where(eq(listings.id, id));
  return row?.status ?? 'gone';
}

async function systemCodes(conversationId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ data: messages.data })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), eq(messages.type, 'system')))
    .orderBy(messages.createdAt);
  return rows.map((row) => (row.data !== null && 'code' in row.data ? row.data.code : '?'));
}

async function eventsOf(aggregateId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ eventType: outboxEvents.eventType })
    .from(outboxEvents)
    .where(eq(outboxEvents.aggregateId, aggregateId))
    .orderBy(outboxEvents.createdAt);
  return rows.map((row) => row.eventType);
}

function updatesFor(negotiationId: string, userId: string): OfferUpdatedEvent[] {
  return offerUpdates
    .filter((entry) => entry.userId === userId && entry.event.negotiation.id === negotiationId)
    .map((entry) => entry.event);
}

describe('offer expiry', () => {
  it('expires a pending offer past its deadline, notifies both members, once', async () => {
    const { expiry } = services();
    const listing = await activeListing();
    const due = await startNegotiation(listing.id);
    const notDue = await startNegotiation(listing.id);
    await backdate(due);

    const first = await expiry.expireOffers();
    expect(first.expired).toBeGreaterThanOrEqual(1);

    const negotiation = await negotiationOf(due.negotiation.id);
    expect(negotiation).toMatchObject({ status: 'expired', expiresAt: null, declineReason: null });
    expect(negotiation.closedAt).not.toBeNull();
    expect(await offerOf(due.offer.id)).toMatchObject({ status: 'expired' });
    expect(await systemCodes(negotiation.conversationId)).toEqual(['offer.expired']);
    expect(await eventsOf(negotiation.id)).toEqual(['offer.negotiation_closed']);

    // The notice to both members, and each member's own view of the card.
    const notice = chatMessages.find((m) => m.event.conversationId === negotiation.conversationId);
    expect(notice?.userIds).toEqual([negotiation.buyerId, sellerId]);
    expect(notice?.event.message.system).toEqual({ code: 'offer.expired', params: {} });
    const [buyerView] = updatesFor(negotiation.id, negotiation.buyerId);
    const [sellerView] = updatesFor(negotiation.id, sellerId);
    expect(negotiationSchema.safeParse(buyerView?.negotiation).success).toBe(true);
    expect(buyerView?.negotiation).toMatchObject({
      role: 'buyer',
      status: 'expired',
      allowedActions: [],
    });
    expect(sellerView?.negotiation.role).toBe('seller');

    // The negotiation not yet due is untouched.
    expect((await negotiationOf(notDue.negotiation.id)).status).toBe('awaiting_seller');

    // Running again changes nothing and broadcasts nothing about it.
    chatMessages.length = 0;
    offerUpdates.length = 0;
    await expiry.expireOffers();
    expect(await systemCodes(negotiation.conversationId)).toEqual(['offer.expired']);
    expect(updatesFor(negotiation.id, negotiation.buyerId)).toEqual([]);
  });

  it('pages through more due offers than one batch', async () => {
    const { expiry } = services();
    const listing = await activeListing();
    const all: Started[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = await startNegotiation(listing.id);
      await backdate(started);
      all.push(started);
    }
    await expiry.expireOffers();
    for (const started of all) {
      expect((await negotiationOf(started.negotiation.id)).status).toBe('expired');
    }
  });

  it('never expires an offer accepted while the sweep runs (accept holds the locks)', async () => {
    const { expiry } = services();
    const listing = await activeListing();
    const started = await startNegotiation(listing.id);
    await backdate(started);

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let signalLocked: () => void = () => undefined;
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    // The API's accept: listing, then negotiation, locked; it commits after the sweep ran.
    const accepting = db.primary.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM listings WHERE id = ${listing.id}::uuid FOR UPDATE`);
      await tx.execute(
        sql`SELECT id FROM negotiations WHERE id = ${started.negotiation.id}::uuid FOR UPDATE`,
      );
      signalLocked();
      await gate;
      await acceptInTx(tx, started);
    });
    await locked;

    // The sweep does not wait for the accept: it skips the busy row.
    const result = await expiry.expireOffers();
    expect(result.expired).toBe(0);
    expect(result.skipped).toBeGreaterThanOrEqual(1);
    release();
    await accepting;

    // A later sweep sees the accepted negotiation and leaves it alone.
    await expiry.expireOffers();
    expect(await negotiationOf(started.negotiation.id)).toMatchObject({ status: 'accepted' });
    expect(await offerOf(started.offer.id)).toMatchObject({ status: 'accepted' });
    expect(await listingStatus(listing.id)).toBe('reserved');
    expect(await systemCodes(started.negotiation.conversationId)).toEqual([]);
  });

  it('two sweeps at the same time expire each negotiation exactly once', async () => {
    const first = services();
    const second = services();
    const listing = await activeListing();
    const all: Started[] = [];
    for (let i = 0; i < 6; i += 1) {
      const started = await startNegotiation(listing.id);
      await backdate(started);
      all.push(started);
    }
    await Promise.all([first.expiry.expireOffers(), second.expiry.expireOffers()]);
    // Rows one sweep skipped while the other held them are done by the next run.
    await first.expiry.expireOffers();
    for (const started of all) {
      expect((await negotiationOf(started.negotiation.id)).status).toBe('expired');
      expect(await systemCodes(started.negotiation.conversationId)).toEqual(['offer.expired']);
      expect(await eventsOf(started.negotiation.id)).toEqual(['offer.negotiation_closed']);
    }
  });
});

describe('reservation expiry', () => {
  it('returns the listing to active and tells the reserved buyer and the backup buyers', async () => {
    const { expiry } = services();
    const listing = await activeListing();
    const winner = await startNegotiation(listing.id);
    await accept(winner, 24 * HOUR);
    const backup = await startNegotiation(listing.id);
    // The reservation's time ran out.
    await db.primary
      .update(reservations)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(reservations.negotiationId, winner.negotiation.id));

    // Before: a backup offer the seller cannot accept.
    expect(await listingStatus(listing.id)).toBe('reserved');

    await expiry.expireReservations();

    const reservation = await reservationOf(winner.negotiation.id);
    expect(reservation).toMatchObject({ status: 'expired', cancelledBy: null });
    expect(reservation.endedAt).not.toBeNull();
    expect(await listingStatus(listing.id)).toBe('active');
    expect(invalidated).toContain(listing.id);
    expect(await systemCodes(winner.negotiation.conversationId)).toEqual([
      'offer.reservation_expired',
    ]);
    expect(await systemCodes(backup.negotiation.conversationId)).toEqual([
      'offer.listing_available',
    ]);
    expect(await eventsOf(winner.negotiation.id)).toEqual(['offer.reservation_ended']);
    // Back in search (the indexer reads the row).
    expect(await eventsOf(listing.id)).toContain('listing.updated');

    // The backup is a normal offer again: the seller can accept it now.
    const [sellerView] = updatesFor(backup.negotiation.id, sellerId);
    expect(sellerView?.negotiation).toMatchObject({ isBackup: false, status: 'awaiting_seller' });
    expect(sellerView?.negotiation.allowedActions).toContain('accept');
    const [winnerView] = updatesFor(winner.negotiation.id, winner.negotiation.buyerId);
    expect(winnerView?.negotiation.reservation).toMatchObject({ status: 'expired' });

    // Running again is a no-op.
    chatMessages.length = 0;
    await expiry.expireReservations();
    expect(await systemCodes(backup.negotiation.conversationId)).toEqual([
      'offer.listing_available',
    ]);
    expect(chatMessages).toEqual([]);
  });

  it('leaves a reservation that has not run out alone', async () => {
    const { expiry } = services();
    const listing = await activeListing();
    const winner = await startNegotiation(listing.id);
    await accept(winner, 24 * HOUR);
    await expiry.expireReservations();
    expect((await reservationOf(winner.negotiation.id)).status).toBe('active');
    expect(await listingStatus(listing.id)).toBe('reserved');
  });
});

describe('listing changes', () => {
  it('a sold listing declines the backup offers and completes the reservation, once', async () => {
    const { listingEvents } = services();
    const listing = await activeListing();
    const winner = await startNegotiation(listing.id);
    await accept(winner);
    const backup = await startNegotiation(listing.id);
    const countered = await startNegotiation(listing.id);
    // The seller marks it sold (API): reserved → sold.
    await setListing(listing.id, { status: 'sold', soldAt: new Date() });

    await expect(listingEvents.handleListingEvent('listing.sold', listing.id)).resolves.toEqual({
      closed: 2,
      reservationEnded: true,
      stale: false,
    });

    for (const started of [backup, countered]) {
      expect(await negotiationOf(started.negotiation.id)).toMatchObject({
        status: 'declined',
        declineReason: 'listing_sold',
        expiresAt: null,
      });
      expect(await offerOf(started.offer.id)).toMatchObject({ status: 'declined' });
      const [buyerView] = updatesFor(started.negotiation.id, started.negotiation.buyerId);
      expect(buyerView?.negotiation).toMatchObject({
        status: 'declined',
        closedReason: 'listing_sold',
        declinedAutomatically: false,
        allowedActions: [],
      });
    }
    expect(await reservationOf(winner.negotiation.id)).toMatchObject({ status: 'completed' });
    expect(await negotiationOf(winner.negotiation.id)).toMatchObject({ status: 'accepted' });

    // A retried job (or the API having done it already) finds nothing to do.
    offerUpdates.length = 0;
    await expect(listingEvents.handleListingEvent('listing.sold', listing.id)).resolves.toEqual({
      closed: 0,
      reservationEnded: false,
      stale: false,
    });
    expect(offerUpdates).toEqual([]);
  });

  it('a deleted listing ends its negotiations as unavailable', async () => {
    const { listingEvents } = services();
    const listing = await activeListing();
    const started = await startNegotiation(listing.id);
    await setListing(listing.id, { status: 'archived', archivedAt: new Date() });

    await listingEvents.handleListingEvent('listing.archived', listing.id);
    expect(await negotiationOf(started.negotiation.id)).toMatchObject({
      status: 'declined',
      declineReason: 'listing_unavailable',
    });
  });

  it('a late "expired" event for a renewed listing changes nothing', async () => {
    const { listingEvents } = services();
    const listing = await activeListing();
    await setListing(listing.id, { status: 'expired' });
    await setListing(listing.id, {
      status: 'active',
      expiresAt: new Date(Date.now() + 30 * 24 * HOUR),
    });
    const started = await startNegotiation(listing.id);

    await expect(
      listingEvents.handleListingEvent('listing.expired', listing.id),
    ).resolves.toMatchObject({ stale: true, closed: 0 });
    expect((await negotiationOf(started.negotiation.id)).status).toBe('awaiting_seller');
  });

  it('an expiry sweep and a sold listing at the same time leave one consistent state', async () => {
    const { expiry, listingEvents } = services();
    const listing = await activeListing();
    const started = await startNegotiation(listing.id);
    await backdate(started);
    await setListing(listing.id, { status: 'sold', soldAt: new Date() });

    await Promise.all([
      expiry.expireOffers(),
      listingEvents.handleListingEvent('listing.sold', listing.id),
    ]);
    await expiry.expireOffers();

    const negotiation = await negotiationOf(started.negotiation.id);
    // Whichever came first wins; the other found it closed.
    expect(['expired', 'declined']).toContain(negotiation.status);
    expect(await eventsOf(negotiation.id)).toEqual(['offer.negotiation_closed']);
    const offer = await offerOf(started.offer.id);
    expect(offer.status).toBe(negotiation.status === 'expired' ? 'expired' : 'declined');
  });
});

// Integration test: needs the PostgreSQL from docker-compose.yml.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  conversations,
  createDatabase,
  type Database,
  enqueueOfferEvent,
  type Listing,
  listings,
  marketplaceSettings,
  type Negotiation,
  negotiations,
  type NewListing,
  type NewNegotiation,
  type NewOffer,
  OfferOutboxEvent,
  offers,
  outboxEvents,
  reservations,
  users,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let sellerId: string;
let buyerId: string;
let otherBuyerId: string;
let categoryId: string;

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

const HOUR = 3600_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-offers-test' });
  const [seller, buyer, other] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000401' }, { phone: '+919700000402' }, { phone: '+919700000403' }])
    .returning();
  if (seller === undefined || buyer === undefined || other === undefined) {
    throw new Error('no users');
  }
  sellerId = seller.id;
  buyerId = buyer.id;
  otherBuyerId = other.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'offers-test-furniture', name: { en: 'Furniture' } })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

interface PgFailure {
  readonly code: string | undefined;
  readonly constraint: string | undefined;
}

async function failure(promise: Promise<unknown>): Promise<PgFailure | undefined> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
    const pg = cause as { code?: string; constraint?: string };
    return { code: pg.code, constraint: pg.constraint };
  }
  return undefined;
}

function setListing(id: string, values: Partial<NewListing>): Promise<Listing[]> {
  return db.primary.update(listings).set(values).where(eq(listings.id, id)).returning();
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
  const [active] = await setListing(listing.id, {
    status: 'active',
    publishedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 24 * HOUR),
  });
  if (active === undefined) throw new Error('not updated');
  return active;
}

async function conversationFor(listingId: string, buyer = buyerId): Promise<string> {
  const [row] = await db.primary
    .insert(conversations)
    .values({ listingId, buyerId: buyer, sellerId })
    .returning({ id: conversations.id });
  if (row === undefined) throw new Error('no conversation');
  return row.id;
}

interface Started {
  readonly listing: Listing;
  readonly negotiation: Negotiation;
  readonly offerId: string;
}

/** An active listing with a negotiation awaiting the seller and its pending first offer. */
async function started(values: Partial<NewNegotiation> = {}): Promise<Started> {
  const listing = await activeListing();
  const conversationId = await conversationFor(listing.id);
  const expiresAt = new Date(Date.now() + 24 * HOUR);
  const [negotiation] = await db.primary
    .insert(negotiations)
    .values({ listingId: listing.id, buyerId, sellerId, conversationId, expiresAt, ...values })
    .returning();
  if (negotiation === undefined) throw new Error('no negotiation');
  const offer = await insertOffer({
    negotiationId: negotiation.id,
    round: 1,
    kind: 'buyer_range',
    minPaise: 900_000,
    maxPaise: 1_200_000,
    expiresAt,
  });
  const [updated] = await db.primary
    .update(negotiations)
    .set({ currentOfferId: offer })
    .where(eq(negotiations.id, negotiation.id))
    .returning();
  if (updated === undefined) throw new Error('not updated');
  return { listing, negotiation: updated, offerId: offer };
}

async function insertOffer(values: NewOffer): Promise<string> {
  const [row] = await db.primary.insert(offers).values(values).returning({ id: offers.id });
  if (row === undefined) throw new Error('no offer');
  return row.id;
}

function setNegotiation(id: string, values: Partial<NewNegotiation>): Promise<Negotiation[]> {
  return db.primary.update(negotiations).set(values).where(eq(negotiations.id, id)).returning();
}

const closed = (status: 'expired' | 'withdrawn'): Partial<NewNegotiation> => ({
  status,
  expiresAt: null,
  closedAt: new Date(),
});

describe('marketplace_settings', () => {
  it('has the default row from the migration', async () => {
    const rows = await db.primary.select().from(marketplaceSettings);
    expect(rows).toEqual([
      expect.objectContaining({
        id: 1,
        minOfferPercent: 40,
        maxBuyerProposals: 3,
        offerExpiryHours: 24,
        reservationHours: 24,
        negotiationCooldownHours: 6,
        maxNegotiationsPerWindow: 2,
        negotiationWindowDays: 7,
        escrowAutoReleaseHours: 48,
        buyerProtectionFeeBps: 200,
      }),
    ]);
  });

  it('keeps exactly one row with values in range', async () => {
    expect(await failure(db.primary.insert(marketplaceSettings).values({ id: 2 }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
    expect(await failure(db.primary.delete(marketplaceSettings))).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'marketplace_settings_single_row_check',
    });
    for (const values of [
      { minOfferPercent: 0 },
      { minOfferPercent: 101 },
      { maxBuyerProposals: 0 },
      { maxBuyerProposals: 11 },
      { buyerProtectionFeeBps: 10_001 },
    ]) {
      expect(await failure(db.primary.update(marketplaceSettings).set(values))).toMatchObject({
        code: CHECK_VIOLATION,
      });
    }
  });
});

describe('negotiations', () => {
  it('allows one open negotiation per listing and buyer', async () => {
    const { listing, negotiation } = await started();
    expect(negotiation).toMatchObject({
      status: 'awaiting_seller',
      proposals: 1,
      closedAt: null,
      agreedPricePaise: null,
      declineReason: null,
    });
    const again = failure(
      db.primary.insert(negotiations).values({
        listingId: listing.id,
        buyerId,
        sellerId,
        conversationId: negotiation.conversationId,
        expiresAt: new Date(Date.now() + HOUR),
      }),
    );
    expect(await again).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'negotiations_open_listing_buyer_key',
    });
    // Once closed, a new one may start.
    await setNegotiation(negotiation.id, closed('withdrawn'));
    const [next] = await db.primary
      .insert(negotiations)
      .values({
        listingId: listing.id,
        buyerId,
        sellerId,
        conversationId: negotiation.conversationId,
        expiresAt: new Date(Date.now() + HOUR),
      })
      .returning();
    expect(next?.status).toBe('awaiting_seller');
  });

  it('requires the listing seller and the chat of the listing and buyer', async () => {
    const listing = await activeListing();
    const conversationId = await conversationFor(listing.id);
    const expiresAt = new Date(Date.now() + HOUR);
    expect(
      await failure(
        db.primary
          .insert(negotiations)
          .values({
            listingId: listing.id,
            buyerId,
            sellerId: otherBuyerId,
            conversationId,
            expiresAt,
          }),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION });
    expect(
      await failure(
        db.primary.insert(negotiations).values({
          listingId: listing.id,
          buyerId: otherBuyerId,
          sellerId,
          conversationId,
          expiresAt,
        }),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'negotiations_conversation_check' });
  });

  it('is created awaiting the seller with one proposal, or auto-declined', async () => {
    const listing = await activeListing();
    const conversationId = await conversationFor(listing.id);
    const base = { listingId: listing.id, buyerId, sellerId, conversationId };
    expect(
      await failure(
        db.primary
          .insert(negotiations)
          .values({ ...base, status: 'awaiting_buyer', expiresAt: new Date(Date.now() + HOUR) }),
      ),
    ).toMatchObject({ constraint: 'negotiations_status_transition_check' });
    expect(
      await failure(
        db.primary
          .insert(negotiations)
          .values({ ...base, proposals: 2, expiresAt: new Date(Date.now() + HOUR) }),
      ),
    ).toMatchObject({ constraint: 'negotiations_proposals_transition_check' });
    expect(
      await failure(
        db.primary.insert(negotiations).values({
          ...base,
          status: 'declined',
          declineReason: 'by_seller',
          closedAt: new Date(),
        }),
      ),
    ).toMatchObject({ constraint: 'negotiations_status_transition_check' });
    const [autoDeclined] = await db.primary
      .insert(negotiations)
      .values({ ...base, status: 'declined', declineReason: 'below_minimum', closedAt: new Date() })
      .returning();
    expect(autoDeclined?.status).toBe('declined');
  });

  it('keeps status, closing time, price, reason and deadline consistent', async () => {
    const { negotiation } = await started();
    const cases: Partial<NewNegotiation>[] = [
      // Closed without closed_at.
      { status: 'withdrawn', expiresAt: null },
      // Open without a deadline.
      { expiresAt: null },
      // Accepted without a price.
      { status: 'accepted', expiresAt: null, closedAt: new Date() },
      // Declined without a reason.
      { status: 'declined', expiresAt: null, closedAt: new Date() },
      // A reason while open.
      { declineReason: 'by_seller' },
      // Price in paise.
      {
        status: 'accepted',
        agreedPricePaise: 1_000_050,
        expiresAt: null,
        closedAt: new Date(),
      },
    ];
    for (const values of cases) {
      expect(
        await failure(setNegotiation(negotiation.id, values)),
        JSON.stringify(values),
      ).toMatchObject({ code: CHECK_VIOLATION });
    }
  });

  it('follows the state machine', async () => {
    // awaiting_seller → awaiting_buyer → awaiting_seller (proposals + 1) → accepted.
    const { negotiation } = await started();
    await setNegotiation(negotiation.id, { status: 'awaiting_buyer' });
    expect(
      await failure(setNegotiation(negotiation.id, { status: 'awaiting_seller' })),
    ).toMatchObject({ constraint: 'negotiations_proposals_transition_check' });
    await setNegotiation(negotiation.id, { status: 'awaiting_seller', proposals: 2 });
    const [accepted] = await setNegotiation(negotiation.id, {
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      expiresAt: null,
      closedAt: new Date(),
    });
    expect(accepted?.status).toBe('accepted');
    // Final: no further change.
    for (const values of [
      { ...closed('withdrawn'), agreedPricePaise: null },
      {
        status: 'awaiting_seller' as const,
        expiresAt: new Date(),
        closedAt: null,
        agreedPricePaise: null,
      },
      { agreedPricePaise: 1_200_000 },
    ]) {
      expect(await failure(setNegotiation(negotiation.id, values))).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'negotiations_status_transition_check',
      });
    }
  });

  it('never counts more buyer proposals than the setting allows', async () => {
    const { negotiation } = await started();
    await setNegotiation(negotiation.id, { status: 'awaiting_buyer' });
    await setNegotiation(negotiation.id, { status: 'awaiting_seller', proposals: 2 });
    await setNegotiation(negotiation.id, { status: 'awaiting_buyer' });
    await setNegotiation(negotiation.id, { status: 'awaiting_seller', proposals: 3 });
    await setNegotiation(negotiation.id, { status: 'awaiting_buyer' });
    expect(
      await failure(setNegotiation(negotiation.id, { status: 'awaiting_seller', proposals: 4 })),
    ).toMatchObject({ constraint: 'negotiations_proposals_transition_check' });
    // Not on a seller move either.
    expect(await failure(setNegotiation(negotiation.id, { proposals: 2 }))).toMatchObject({
      constraint: 'negotiations_proposals_transition_check',
    });
  });

  it('declines from awaiting_buyer only automatically or because of the listing', async () => {
    const { negotiation } = await started();
    await setNegotiation(negotiation.id, { status: 'awaiting_buyer' });
    const declined = (reason: Negotiation['declineReason'], proposals = 1) =>
      setNegotiation(negotiation.id, {
        status: 'declined',
        declineReason: reason,
        expiresAt: null,
        closedAt: new Date(),
        proposals,
      });
    expect(await failure(declined('by_seller'))).toMatchObject({
      constraint: 'negotiations_status_transition_check',
    });
    // An auto-declined buyer counter counts as a proposal.
    expect(await failure(declined('below_minimum'))).toMatchObject({
      constraint: 'negotiations_proposals_transition_check',
    });
    const [row] = await declined('below_minimum', 2);
    expect(row).toMatchObject({ status: 'declined', declineReason: 'below_minimum', proposals: 2 });

    const other = await started();
    await setNegotiation(other.negotiation.id, { status: 'awaiting_buyer' });
    const [sold] = await setNegotiation(other.negotiation.id, {
      status: 'declined',
      declineReason: 'listing_sold',
      expiresAt: null,
      closedAt: new Date(),
    });
    expect(sold?.declineReason).toBe('listing_sold');
  });

  it('never changes listing, members or conversation', async () => {
    const { negotiation } = await started();
    const listing = await activeListing();
    expect(await failure(setNegotiation(negotiation.id, { listingId: listing.id }))).toMatchObject({
      constraint: 'negotiations_immutable_check',
    });
    expect(await failure(setNegotiation(negotiation.id, { buyerId: otherBuyerId }))).toMatchObject({
      constraint: 'negotiations_immutable_check',
    });
  });

  it('points current_offer_id at one of its own offers', async () => {
    const first = await started();
    const second = await started();
    expect(
      await failure(setNegotiation(first.negotiation.id, { currentOfferId: second.offerId })),
    ).toMatchObject({ code: '23503' });
  });
});

describe('offers', () => {
  it('checks the content of each kind', async () => {
    const { negotiation } = await started();
    await db.primary
      .update(offers)
      .set({ status: 'countered', respondedAt: new Date() })
      .where(eq(offers.negotiationId, negotiation.id));
    const base = {
      negotiationId: negotiation.id,
      round: 1,
      expiresAt: new Date(Date.now() + HOUR),
    };
    const bad: NewOffer[] = [
      { ...base, kind: 'buyer_range', minPaise: 900_000 },
      { ...base, kind: 'buyer_range', minPaise: 1_200_000, maxPaise: 900_000 },
      { ...base, kind: 'buyer_range', minPaise: 900_050, maxPaise: 1_000_000 },
      { ...base, kind: 'buyer_range', minPaise: 900_000, maxPaise: 1_000_000, pricePaise: 950_000 },
      { ...base, kind: 'buyer_range', minPaise: 900_000, maxPaise: 1_000_000, message: ' hi ' },
      {
        ...base,
        kind: 'buyer_range',
        minPaise: 900_000,
        maxPaise: 1_000_000,
        message: 'a'.repeat(501),
      },
      { ...base, kind: 'seller_counter' },
      { ...base, kind: 'seller_counter', pricePaise: 1_300_000, message: 'hello' },
      { ...base, kind: 'seller_counter', pricePaise: 1_300_000, round: 0 },
      // Accepted without a price, and a price while pending.
      {
        ...base,
        kind: 'seller_counter',
        pricePaise: 1_300_000,
        status: 'pending',
        acceptedPricePaise: 1,
      },
    ];
    for (const values of bad) {
      expect(await failure(insertOffer(values)), JSON.stringify(values)).toMatchObject({
        code: CHECK_VIOLATION,
      });
    }
    expect(await insertOffer({ ...base, kind: 'seller_counter', pricePaise: 1_300_000 })).toEqual(
      expect.any(String),
    );
  });

  it('allows one pending offer per negotiation', async () => {
    const { negotiation } = await started();
    expect(
      await failure(
        insertOffer({
          negotiationId: negotiation.id,
          round: 1,
          kind: 'seller_counter',
          pricePaise: 1_300_000,
          expiresAt: new Date(Date.now() + HOUR),
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'offers_pending_negotiation_key' });
  });

  it('is created pending (or auto-declined) and only a pending offer changes', async () => {
    const { negotiation, offerId } = await started();
    expect(
      await failure(
        insertOffer({
          negotiationId: negotiation.id,
          round: 1,
          kind: 'seller_counter',
          pricePaise: 1_300_000,
          status: 'accepted',
          acceptedPricePaise: 1_300_000,
          respondedAt: new Date(),
          expiresAt: new Date(Date.now() + HOUR),
        }),
      ),
    ).toMatchObject({ constraint: 'offers_status_transition_check' });
    // Amounts never change.
    expect(
      await failure(
        db.primary.update(offers).set({ maxPaise: 1_300_000 }).where(eq(offers.id, offerId)),
      ),
    ).toMatchObject({ constraint: 'offers_immutable_check' });
    // The deadline of a pending offer may move.
    await db.primary
      .update(offers)
      .set({ expiresAt: new Date(Date.now() - HOUR) })
      .where(eq(offers.id, offerId));
    await db.primary
      .update(offers)
      .set({ status: 'accepted', acceptedPricePaise: 1_000_000, respondedAt: new Date() })
      .where(eq(offers.id, offerId));
    expect(
      await failure(
        db.primary
          .update(offers)
          .set({ status: 'declined', acceptedPricePaise: null })
          .where(eq(offers.id, offerId)),
      ),
    ).toMatchObject({ constraint: 'offers_status_transition_check' });
  });
});

describe('reservations', () => {
  async function accepted(): Promise<Started> {
    const result = await started();
    await setNegotiation(result.negotiation.id, {
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      expiresAt: null,
      closedAt: new Date(),
    });
    return result;
  }

  function reserve(result: Started, values: Partial<typeof reservations.$inferInsert> = {}) {
    return db.primary
      .insert(reservations)
      .values({
        listingId: result.listing.id,
        buyerId,
        negotiationId: result.negotiation.id,
        pricePaise: 1_100_000,
        expiresAt: new Date(Date.now() + 24 * HOUR),
        ...values,
      })
      .returning();
  }

  it('holds a listing for one buyer at a time', async () => {
    const result = await accepted();
    const [reservation] = await reserve(result);
    expect(reservation).toMatchObject({ status: 'active', endedAt: null, cancelledBy: null });

    // A second accepted negotiation (another buyer) on the same listing cannot reserve it too.
    const conversationId = await conversationFor(result.listing.id, otherBuyerId);
    const [other] = await db.primary
      .insert(negotiations)
      .values({
        listingId: result.listing.id,
        buyerId: otherBuyerId,
        sellerId,
        conversationId,
        expiresAt: new Date(Date.now() + HOUR),
      })
      .returning();
    if (other === undefined) throw new Error('no negotiation');
    await setNegotiation(other.id, {
      status: 'accepted',
      agreedPricePaise: 1_200_000,
      expiresAt: null,
      closedAt: new Date(),
    });
    expect(
      await failure(
        db.primary.insert(reservations).values({
          listingId: result.listing.id,
          buyerId: otherBuyerId,
          negotiationId: other.id,
          pricePaise: 1_200_000,
          expiresAt: new Date(Date.now() + 24 * HOUR),
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'reservations_active_listing_key' });
    // One reservation per negotiation.
    expect(await failure(reserve(result))).toMatchObject({ code: UNIQUE_VIOLATION });
  });

  it('belongs to the listing and buyer of its negotiation', async () => {
    const result = await accepted();
    expect(await failure(reserve(result, { buyerId: otherBuyerId }))).toMatchObject({
      constraint: 'reservations_negotiation_check',
    });
  });

  it('ends once: completed, expired or cancelled (by someone)', async () => {
    const result = await accepted();
    const [reservation] = await reserve(result);
    if (reservation === undefined) throw new Error('no reservation');
    const update = (values: Partial<typeof reservations.$inferInsert>) =>
      db.primary.update(reservations).set(values).where(eq(reservations.id, reservation.id));
    expect(await failure(update({ status: 'cancelled', endedAt: new Date() }))).toMatchObject({
      code: CHECK_VIOLATION,
    });
    expect(await failure(update({ status: 'expired' }))).toMatchObject({ code: CHECK_VIOLATION });
    expect(await failure(update({ pricePaise: 1_000_000 }))).toMatchObject({
      constraint: 'reservations_immutable_check',
    });
    await update({ status: 'cancelled', cancelledBy: 'seller', endedAt: new Date() });
    expect(
      await failure(update({ status: 'active', cancelledBy: null, endedAt: null })),
    ).toMatchObject({ constraint: 'reservations_status_transition_check' });
    // The listing can be reserved again.
    const listingId = result.listing.id;
    const count = await db.primary.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM reservations WHERE listing_id = ${listingId} AND status = 'active'`,
    );
    expect(count.rows[0]?.n).toBe(0);
  });
});

describe('offer events', () => {
  it('records an offer event in the outbox', async () => {
    const { listing, negotiation } = await started();
    const id = await enqueueOfferEvent(db.primary, OfferOutboxEvent.NegotiationStarted, {
      negotiationId: negotiation.id,
      listingId: listing.id,
      buyerId,
      sellerId,
      status: 'awaiting_seller',
    });
    const [row] = await db.primary.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row).toMatchObject({
      aggregateType: 'negotiation',
      aggregateId: negotiation.id,
      eventType: 'offer.negotiation_started',
      payload: {
        negotiationId: negotiation.id,
        listingId: listing.id,
        buyerId,
        sellerId,
        status: 'awaiting_seller',
      },
    });
  });
});

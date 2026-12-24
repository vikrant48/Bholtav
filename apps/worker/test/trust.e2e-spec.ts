// Integration test: needs the PostgreSQL from docker-compose.yml. Covers reviews + Trust Score
// (Step 18) in the worker: a completed order and two reviews → the reviewee's user_trust row
// (score, badges, counts) and a `trust.score_changed` event; a recompute with unchanged data is a
// no-op; the review-reveal job reveals a hidden review once the window ended, once; a completed
// order asks both members to rate it.
import {
  and,
  categories,
  conversations,
  type Database,
  eq,
  listings,
  orders,
  outboxEvents,
  reservations,
  reviews,
  users,
  userTrust,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import type { Env } from '../src/config/env.js';
import type { NotificationDispatcher } from '../src/notifications/notification-dispatcher.service.js';
import type { NewCenterNotification } from '../src/notifications/notifications.repository.js';
import { ReviewEventsService } from '../src/trust/review-events.service.js';
import { ReviewRevealService } from '../src/trust/review-reveal.service.js';
import type { TrustScoreRequests } from '../src/trust/trust-score-requests.js';
import { TrustScoreService } from '../src/trust/trust-score.service.js';
import { TrustRepository } from '../src/trust/trust.repository.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PRICE = 800_000;

let database: TestDatabase;
let db: Database;
let env: Env;
let categoryId: string;
let repository: TrustRepository;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-trust-test');
  env = testEnv({ DATABASE_URL: database.url, TRUST_BATCH_SIZE: '1' });
  repository = new TrustRepository(db);
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'trust-worker-test', name: { en: 'Test' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

let phoneCounter = 0;
async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({
      phone: `+9197000018${String(phoneCounter).padStart(2, '0')}`,
      phoneVerifiedAt: new Date(),
    })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

/** A meet-in-person order, completed at `completedAt`, as the API leaves it. */
async function completedOrder(sellerId: string, buyerId: string, completedAt: Date) {
  const now = new Date();
  const [listing] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Wooden study table',
      description: 'Solid wood study table with two drawers, light marks on the top surface.',
      condition: 'good',
      pricePaise: PRICE,
      location: { lat: 18.5204, lng: 73.8567 },
    })
    .returning({ id: listings.id });
  if (listing === undefined) throw new Error('no listing');
  const setListing = (values: Partial<typeof listings.$inferInsert>) =>
    db.primary.update(listings).set(values).where(eq(listings.id, listing.id));
  await setListing({ status: 'pending_review', submittedAt: now });
  await setListing({
    status: 'active',
    publishedAt: now,
    expiresAt: new Date(now.getTime() + 30 * DAY),
  });
  await setListing({ status: 'reserved' });
  const [conversation] = await db.primary
    .insert(conversations)
    .values({ listingId: listing.id, buyerId, sellerId })
    .returning({ id: conversations.id });
  const [reservation] = await db.primary
    .insert(reservations)
    .values({
      listingId: listing.id,
      buyerId,
      source: 'buy_now',
      pricePaise: PRICE,
      expiresAt: new Date(now.getTime() + DAY),
    })
    .returning({ id: reservations.id });
  if (conversation === undefined || reservation === undefined) throw new Error('no rows');
  const [order] = await db.primary
    .insert(orders)
    .values({
      listingId: listing.id,
      conversationId: conversation.id,
      reservationId: reservation.id,
      buyerId,
      sellerId,
      source: 'buy_now',
      method: 'meet_in_person',
      status: 'awaiting_meetup',
      pricePaise: PRICE,
      totalPaise: PRICE,
      meetupDeadlineAt: new Date(now.getTime() + 7 * DAY),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error('no order');
  await db.primary
    .update(orders)
    .set({ status: 'completed', completedAt })
    .where(eq(orders.id, order.id));
  return { orderId: order.id, listingId: listing.id };
}

async function review(
  orderId: string,
  reviewerId: string,
  revieweeId: string,
  role: 'buyer' | 'seller',
  rating: number,
): Promise<string> {
  const [row] = await db.primary
    .insert(reviews)
    .values({ orderId, reviewerId, revieweeId, reviewerRole: role, rating })
    .returning({ id: reviews.id });
  if (row === undefined) throw new Error('no review');
  return row.id;
}

async function eventsOf(aggregateType: string, aggregateId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(
      and(eq(outboxEvents.aggregateType, aggregateType), eq(outboxEvents.aggregateId, aggregateId)),
    );
  return rows.map((row) => row.type);
}

function trustRows(userId: string) {
  return db.primary.select().from(userTrust).where(eq(userTrust.userId, userId));
}

describe('trust score', () => {
  it('scores from visible reviews only; a recompute without changes is a no-op', async () => {
    const sellerId = await user();
    const buyerId = await user();
    const { orderId } = await completedOrder(sellerId, buyerId, new Date());
    const service = new TrustScoreService(repository);

    // The buyer rated; the review is hidden (double-blind), so it does not count yet.
    const buyerReview = await review(orderId, buyerId, sellerId, 'buyer', 5);
    const first = await service.recompute(sellerId);
    expect(first).toMatchObject({ status: 'saved', changed: true });
    const [hidden] = await trustRows(sellerId);
    expect(hidden).toMatchObject({
      isNew: false,
      ratingCount: 0,
      ratingAvg: null,
      completedSales: 1,
      completedPurchases: 0,
    });
    expect(hidden?.badges).toEqual(['phone_verified']);

    // The seller rated too: both reviews become visible (as the API does).
    const sellerReview = await review(orderId, sellerId, buyerId, 'seller', 4);
    const visibleAt = new Date();
    for (const id of [buyerReview, sellerReview]) {
      await db.primary.update(reviews).set({ visibleAt }).where(eq(reviews.id, id));
    }
    const second = await service.recompute(sellerId);
    expect(second.status).toBe('saved');
    const [scored] = await trustRows(sellerId);
    expect(scored).toMatchObject({ ratingCount: 1, ratingAvg: 5, formulaVersion: 1 });
    expect(scored?.score).toBeGreaterThan(hidden?.score ?? 100);
    expect(scored?.components).toHaveProperty('ratings');

    // Same data again: same row, nothing announced.
    const events = await eventsOf('user_trust', sellerId);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.every((type) => type === 'trust.score_changed')).toBe(true);
    const third = await service.recompute(sellerId);
    expect(third).toMatchObject({ status: 'saved', changed: false, score: scored?.score });
    expect(await eventsOf('user_trust', sellerId)).toHaveLength(events.length);

    // The buyer: one completed purchase, not new any more.
    await service.recompute(buyerId);
    const [buyer] = await trustRows(buyerId);
    expect(buyer).toMatchObject({
      isNew: false,
      completedPurchases: 1,
      ratingCount: 1,
      ratingAvg: 4,
    });
  });
});

describe('review reveal', () => {
  it('reveals a hidden review once the review window ended, once', async () => {
    const sellerId = await user();
    const buyerId = await user();
    const old = await completedOrder(sellerId, buyerId, new Date(Date.now() - 15 * DAY));
    const recent = await completedOrder(sellerId, buyerId, new Date(Date.now() - DAY));
    const due = await review(old.orderId, buyerId, sellerId, 'buyer', 3);
    const second = await review(old.orderId, sellerId, buyerId, 'seller', 4);
    const notDue = await review(recent.orderId, buyerId, sellerId, 'buyer', 5);
    const reveal = new ReviewRevealService(repository, env);

    // Batch size 1: two batches for the two due reviews, then an empty one.
    expect(await reveal.run()).toEqual({ revealed: 2 });
    const rows = await db.primary.select().from(reviews);
    const visible = new Map(rows.map((row) => [row.id, row.visibleAt]));
    expect(visible.get(due)).not.toBeNull();
    expect(visible.get(second)).not.toBeNull();
    expect(visible.get(notDue)).toBeNull();
    expect(await eventsOf('review', due)).toEqual(['review.revealed']);

    expect(await reveal.run()).toEqual({ revealed: 0 });
    expect(await eventsOf('review', due)).toEqual(['review.revealed']);
  });
});

describe('review events', () => {
  it('asks both members to rate a completed order and recomputes both scores', async () => {
    const sellerId = await user();
    const buyerId = await user();
    const { orderId, listingId } = await completedOrder(sellerId, buyerId, new Date());
    const requested: string[] = [];
    const notified: NewCenterNotification[] = [];
    const requests = {
      request: (ids: readonly string[]) => {
        requested.push(...ids);
        return Promise.resolve(ids.length);
      },
    };
    const dispatcher = {
      notify: (rows: readonly NewCenterNotification[]) => {
        notified.push(...rows);
        return Promise.resolve(rows.map((row, index) => ({ ...row, id: String(index) })));
      },
    };
    const service = new ReviewEventsService(
      repository,
      requests as unknown as TrustScoreRequests,
      dispatcher as unknown as NotificationDispatcher,
    );

    const result = await service.handle({
      id: '01890000-0000-7000-8000-000000000001',
      eventType: 'order.completed',
      payload: { orderId, listingId, buyerId, sellerId, status: 'completed', by: 'buyer' },
    });
    expect(result).toEqual({ recomputes: 2, notifications: 2 });
    expect(requested.sort()).toEqual([buyerId, sellerId].sort());
    expect(notified.map((row) => [row.userId, row.content.type])).toEqual([
      [buyerId, 'review.requested'],
      [sellerId, 'review.requested'],
    ]);
    expect(notified[0]?.content).toMatchObject({
      data: { orderId, listingTitle: 'Wooden study table' },
    });
  });
});

// Integration test: needs the PostgreSQL from docker-compose.yml.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  conversations,
  createDatabase,
  type Database,
  listings,
  orders,
  reservations,
  reviews,
  users,
  userTrust,
} from '../src/index.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

let database: TestDatabase;
let db: Database;
let sellerId: string;
let buyerId: string;
let categoryId: string;

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const HOUR = 3600_000;
const PRICE = 800_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-reviews-test' });
  const [seller, buyer] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000701' }, { phone: '+919700000702' }])
    .returning();
  if (seller === undefined || buyer === undefined) throw new Error('no users');
  sellerId = seller.id;
  buyerId = buyer.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'reviews-test-furniture', name: { en: 'Furniture' } })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function failure(promise: Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await promise;
  } catch (error) {
    const cause = (error as { cause?: { code?: string; constraint?: string } }).cause ?? error;
    const pg = cause as { code?: string; constraint?: string };
    return { code: pg.code, constraint: pg.constraint };
  }
  return {};
}

/** A meet-in-person order (reserved by "Buy now"), completed when `complete` is true. */
async function meetupOrder(complete: boolean): Promise<string> {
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
    expiresAt: new Date(now.getTime() + 30 * 24 * HOUR),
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
      expiresAt: new Date(now.getTime() + 24 * HOUR),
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
      meetupDeadlineAt: new Date(now.getTime() + 7 * 24 * HOUR),
    })
    .returning({ id: orders.id });
  if (order === undefined) throw new Error('no order');
  if (complete) {
    await db.primary
      .update(orders)
      .set({ status: 'completed', completedAt: now })
      .where(eq(orders.id, order.id));
  }
  return order.id;
}

describe('reviews', () => {
  it('accepts one review per member of a completed order, in the right role', async () => {
    const orderId = await meetupOrder(true);
    const [review] = await db.primary
      .insert(reviews)
      .values({
        orderId,
        reviewerId: buyerId,
        revieweeId: sellerId,
        reviewerRole: 'buyer',
        rating: 5,
        comment: 'Exactly as described.',
      })
      .returning();
    expect(review?.visibleAt).toBeNull();

    expect(
      await failure(
        db.primary.insert(reviews).values({
          orderId,
          reviewerId: buyerId,
          revieweeId: sellerId,
          reviewerRole: 'buyer',
          rating: 4,
        }),
      ),
    ).toEqual({ code: UNIQUE_VIOLATION, constraint: 'reviews_order_reviewer_key' });

    // The seller cannot pose as the buyer.
    expect(
      await failure(
        db.primary.insert(reviews).values({
          orderId,
          reviewerId: sellerId,
          revieweeId: buyerId,
          reviewerRole: 'buyer',
          rating: 1,
        }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'reviews_order_check' });
  });

  it('refuses reviews of an order that is not completed', async () => {
    const orderId = await meetupOrder(false);
    expect(
      await failure(
        db.primary.insert(reviews).values({
          orderId,
          reviewerId: buyerId,
          revieweeId: sellerId,
          reviewerRole: 'buyer',
          rating: 5,
        }),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'reviews_order_check' });
  });

  it('only reveals a review once and never changes it', async () => {
    const orderId = await meetupOrder(true);
    const [review] = await db.primary
      .insert(reviews)
      .values({
        orderId,
        reviewerId: sellerId,
        revieweeId: buyerId,
        reviewerRole: 'seller',
        rating: 4,
      })
      .returning({ id: reviews.id });
    if (review === undefined) throw new Error('no review');
    const byId = eq(reviews.id, review.id);

    expect(await failure(db.primary.update(reviews).set({ rating: 5 }).where(byId))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'reviews_immutable_check',
    });
    await db.primary.update(reviews).set({ visibleAt: new Date() }).where(byId);
    expect(await failure(db.primary.update(reviews).set({ visibleAt: null }).where(byId))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'reviews_immutable_check',
    });
  });
});

describe('user_trust', () => {
  it('keeps the rating average consistent with the count and allows only known badges', async () => {
    const base = { userId: buyerId, score: 40, isNew: true, formulaVersion: 1 };
    expect(await failure(db.primary.insert(userTrust).values({ ...base, ratingAvg: 4.5 }))).toEqual(
      { code: CHECK_VIOLATION, constraint: 'user_trust_rating_check' },
    );
    expect(
      await failure(db.primary.insert(userTrust).values({ ...base, badges: ['vip'] })),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'user_trust_badges_check' });
    await db.primary.insert(userTrust).values({ ...base, badges: ['new', 'phone_verified'] });
    const [row] = await db.primary.select().from(userTrust).where(eq(userTrust.userId, buyerId));
    expect(row).toMatchObject({ score: 40, badges: ['new', 'phone_verified'], ratingAvg: null });
  });
});

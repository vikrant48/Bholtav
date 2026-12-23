// Integration test: needs the PostgreSQL from docker-compose.yml.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  categories,
  conversations,
  createDatabase,
  type Database,
  type Listing,
  listings,
  marketplaceSettings,
  type NewListing,
  type NewOrderRow,
  type OrderRow,
  orders,
  paymentEvents,
  reservations,
  users,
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
const PRICE = 1_500_000;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = createDatabase({ url: database.url, applicationName: 'bholtav-db-orders-test' });
  const [seller, buyer] = await db.primary
    .insert(users)
    .values([{ phone: '+919700000501' }, { phone: '+919700000502' }])
    .returning();
  if (seller === undefined || buyer === undefined) throw new Error('no users');
  sellerId = seller.id;
  buyerId = buyer.id;
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'orders-test-furniture', name: { en: 'Furniture' } })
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

function setListing(id: string, values: Partial<NewListing>): Promise<Listing[]> {
  return db.primary.update(listings).set(values).where(eq(listings.id, id)).returning();
}

/** An active listing reserved by "Buy now" for the buyer, with its chat. */
async function reservedListing(): Promise<{
  listingId: string;
  reservationId: string;
  conversationId: string;
}> {
  const [listing] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Teak wood dining table',
      description: 'Six seater dining table, solid teak, a few light scratches on top.',
      condition: 'good',
      pricePaise: PRICE,
      location: { lat: 28.61394, lng: 77.20902 },
    })
    .returning();
  if (listing === undefined) throw new Error('no listing');
  const now = new Date();
  await setListing(listing.id, { status: 'pending_review', submittedAt: now });
  await setListing(listing.id, {
    status: 'active',
    publishedAt: now,
    expiresAt: new Date(now.getTime() + 30 * 24 * HOUR),
  });
  await setListing(listing.id, { status: 'reserved' });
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
  return { listingId: listing.id, reservationId: reservation.id, conversationId: conversation.id };
}

async function securePayOrder(): Promise<OrderRow> {
  const reserved = await reservedListing();
  const [order] = await db.primary
    .insert(orders)
    .values({
      ...reserved,
      buyerId,
      sellerId,
      source: 'buy_now',
      method: 'secure_pay',
      status: 'awaiting_payment',
      pricePaise: PRICE,
      buyerFeePaise: 30_000,
      totalPaise: PRICE + 30_000,
      feeBps: 200,
      paymentDeadlineAt: new Date(Date.now() + 24 * HOUR),
    })
    .returning();
  if (order === undefined) throw new Error('no order');
  return order;
}

function setOrder(id: string, values: Partial<NewOrderRow>): Promise<OrderRow[]> {
  return db.primary.update(orders).set(values).where(eq(orders.id, id)).returning();
}

describe('orders', () => {
  it('has the Step 17 settings defaults', async () => {
    const [settings] = await db.primary.select().from(marketplaceSettings);
    expect(settings).toMatchObject({ handoverDays: 7, meetupConfirmHours: 72, meetupDays: 7 });
  });

  it('refuses a Buy now reservation with a negotiation source mismatch', async () => {
    const reserved = await reservedListing();
    expect(
      await failure(
        db.primary.insert(reservations).values({
          listingId: reserved.listingId,
          buyerId,
          source: 'offer',
          pricePaise: PRICE,
          expiresAt: new Date(Date.now() + HOUR),
        }),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'reservations_source_check' });
  });

  it('runs the Secure Pay path and refuses skipped or reversed transitions', async () => {
    const order = await securePayOrder();
    expect(
      await failure(setOrder(order.id, { status: 'completed', completedAt: new Date() })),
    ).toMatchObject({
      code: CHECK_VIOLATION,
      constraint: 'orders_status_transition_check',
    });
    expect(await failure(setOrder(order.id, { status: 'paid', paidAt: new Date() }))).toMatchObject(
      {
        code: CHECK_VIOLATION,
        constraint: 'orders_paid_check',
      },
    );
    await setOrder(order.id, { razorpayOrderId: 'order_TEST000001' });
    const now = new Date();
    const [paid] = await setOrder(order.id, {
      status: 'paid',
      paidAt: now,
      razorpayPaymentId: 'pay_TEST000001',
      handoverDeadlineAt: new Date(now.getTime() + 7 * 24 * HOUR),
    });
    expect(paid?.status).toBe('paid');
    expect(
      await failure(setOrder(order.id, { pricePaise: 100, totalPaise: 30_100 })),
    ).toMatchObject({
      constraint: 'orders_immutable_check',
    });
    await setOrder(order.id, {
      status: 'refunded',
      refundedAt: new Date(),
      refundStatus: 'pending',
    });
    // Final: only the refund status may still change.
    await setOrder(order.id, { refundStatus: 'processed', refundId: 'rfnd_TEST000001' });
    expect(await failure(setOrder(order.id, { releaseAt: new Date() }))).toMatchObject({
      constraint: 'orders_status_transition_check',
    });
  });

  it('allows one open order per listing (and per reservation)', async () => {
    const order = await securePayOrder();
    expect(
      await failure(
        db.primary.insert(orders).values({
          listingId: order.listingId,
          buyerId,
          sellerId,
          conversationId: order.conversationId,
          reservationId: order.reservationId,
          source: 'buy_now',
          method: 'secure_pay',
          status: 'awaiting_payment',
          pricePaise: PRICE,
          totalPaise: PRICE,
          paymentDeadlineAt: new Date(Date.now() + HOUR),
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION });
  });
});

describe('payment_events', () => {
  it('is append-only', async () => {
    const order = await securePayOrder();
    const [event] = await db.primary
      .insert(paymentEvents)
      .values({ orderId: order.id, kind: 'order_created', amountPaise: order.totalPaise })
      .returning();
    if (event === undefined) throw new Error('no event');
    expect(
      await failure(
        db.primary.update(paymentEvents).set({ status: 'x' }).where(eq(paymentEvents.id, event.id)),
      ),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'payment_events_append_only_check' });
    expect(
      await failure(db.primary.delete(paymentEvents).where(eq(paymentEvents.id, event.id))),
    ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'payment_events_append_only_check' });
  });
});

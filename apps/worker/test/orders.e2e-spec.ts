// Integration test: needs the PostgreSQL from docker-compose.yml. Covers the order timers
// (Step 17) with a fake payment gateway (test code only): escrow auto-release, the hand-over
// deadline refund, a failed release retried with backoff, an unpaid order cancelled at its payment
// deadline (listing active again), and repeated runs being no-ops.
import {
  and,
  categories,
  conversations,
  type Database,
  eq,
  type Listing,
  listings,
  type OrderRow,
  orders,
  outboxEvents,
  paymentEvents,
  reservations,
  users,
} from '@bholtav/db';
import { createTestDatabase, type TestDatabase } from '@bholtav/db/testing';
import {
  type PaymentGateway,
  type RazorpayPayment,
  type RazorpayRefund,
  RazorpayError,
  type RazorpayTransfer,
} from '@bholtav/payments';
import type { ChatMessageEvent, OfferUpdatedEvent } from '@bholtav/validation';
import type { ChatEmitter } from '../src/chat/chat-emitter.js';
import type { Env } from '../src/config/env.js';
import type { ListingCache } from '../src/listings/listing-cache.js';
import { MarketplaceSettingsService } from '../src/offers/marketplace-settings.service.js';
import { OfferNotifier } from '../src/offers/offer-notifier.service.js';
import { OffersRepository } from '../src/offers/offers.repository.js';
import { OrderLifecycleService } from '../src/orders/order-lifecycle.service.js';
import { OrderTimersService } from '../src/orders/order-timers.service.js';
import { OrdersRepository } from '../src/orders/orders.repository.js';
import { openTestDatabase } from './support/test-database.js';
import { testEnv } from './support/test-env.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PRICE = 1_500_000;
const FEE = 30_000;

let database: TestDatabase;
let db: Database;
let env: Env;
let sellerId: string;
let categoryId: string;
const chatMessages: ChatMessageEvent[] = [];

/** The fake Razorpay of these tests: records calls, answers like test mode. */
function fakeGateway() {
  const calls = { release: [] as string[], refund: [] as string[] };
  let releaseError: RazorpayError | null = null;
  const transfer = (id: string, paymentId: string): RazorpayTransfer => ({
    id,
    entity: 'transfer',
    status: 'processed',
    source: paymentId,
    recipient: 'acc_TestSeller01',
    amount: PRICE,
    currency: 'INR',
    on_hold: true,
    notes: {},
    created_at: 1_766_000_000,
  });
  const gateway = {
    keyId: 'rzp_test_worker',
    fetchPaymentTransfers: (paymentId: string) =>
      Promise.resolve([transfer(`trf_${paymentId.slice(4)}`, paymentId)]),
    releaseTransfer: (transferId: string) => {
      calls.release.push(transferId);
      if (releaseError !== null) return Promise.reject(releaseError);
      return Promise.resolve({ ...transfer(transferId, 'pay_x'), on_hold: false });
    },
    fetchPayment: (paymentId: string): Promise<RazorpayPayment> =>
      Promise.resolve({
        id: paymentId,
        entity: 'payment',
        amount: PRICE + FEE,
        currency: 'INR',
        status: 'captured',
        amount_refunded: 0,
        created_at: 1_766_000_000,
      }),
    refundPayment: (paymentId: string): Promise<RazorpayRefund> => {
      calls.refund.push(paymentId);
      return Promise.resolve({
        id: `rfnd_${paymentId.slice(4)}`,
        entity: 'refund',
        amount: PRICE + FEE,
        currency: 'INR',
        payment_id: paymentId,
        status: 'pending',
        notes: {},
        created_at: 1_766_000_000,
      });
    },
  };
  return {
    gateway: gateway as unknown as PaymentGateway,
    calls,
    failReleases: (error: RazorpayError | null) => {
      releaseError = error;
    },
  };
}

function timers(gateway: PaymentGateway): OrderTimersService {
  const recorder = {
    message: (_userIds: readonly string[], event: ChatMessageEvent) => {
      chatMessages.push(event);
    },
    offerUpdated: (_userId: string, _event: OfferUpdatedEvent) => undefined,
  };
  const cache = { invalidate: () => Promise.resolve() };
  const offersRepository = new OffersRepository(db);
  const ordersRepository = new OrdersRepository(db);
  const settings = new MarketplaceSettingsService(db);
  const notifier = new OfferNotifier(offersRepository, recorder as unknown as ChatEmitter);
  const lifecycle = new OrderLifecycleService(
    ordersRepository,
    offersRepository,
    notifier,
    settings,
  );
  return new OrderTimersService(
    ordersRepository,
    offersRepository,
    lifecycle,
    settings,
    notifier,
    cache as unknown as ListingCache,
    gateway,
    env,
  );
}

let phoneCounter = 0;
async function user(): Promise<string> {
  phoneCounter += 1;
  const [row] = await db.primary
    .insert(users)
    .values({ phone: `+9197000017${String(phoneCounter).padStart(2, '0')}` })
    .returning();
  if (row === undefined) throw new Error('no user');
  return row.id;
}

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  db = openTestDatabase(database.url, 'bholtav-worker-orders-test');
  env = testEnv({ DATABASE_URL: database.url, ORDER_TIMER_BATCH_SIZE: '2' });
  sellerId = await user();
  const [category] = await db.primary
    .insert(categories)
    .values({ slug: 'orders-worker-test', name: { en: 'Test' }, attributeSchema: [] })
    .returning();
  if (category === undefined) throw new Error('no category');
  categoryId = category.id;
});

beforeEach(() => {
  chatMessages.length = 0;
});

afterAll(async () => {
  await db.close();
  await database.drop();
});

async function reservedListing(): Promise<Listing> {
  const [created] = await db.primary
    .insert(listings)
    .values({
      sellerId,
      categoryId,
      title: 'Sheesham bookshelf',
      description: 'Five shelf bookshelf in sheesham wood, sturdy, minor marks on one side.',
      condition: 'good',
      pricePaise: PRICE,
      location: { lat: 19.076, lng: 72.8777 },
    })
    .returning();
  if (created === undefined) throw new Error('no listing');
  const now = new Date();
  await db.primary
    .update(listings)
    .set({ status: 'pending_review', submittedAt: now })
    .where(eq(listings.id, created.id));
  await db.primary
    .update(listings)
    .set({ status: 'active', publishedAt: now, expiresAt: new Date(now.getTime() + 720 * HOUR) })
    .where(eq(listings.id, created.id));
  const [listing] = await db.primary
    .update(listings)
    .set({ status: 'reserved' })
    .where(eq(listings.id, created.id))
    .returning();
  if (listing === undefined) throw new Error('no listing');
  return listing;
}

/** A Buy now Secure Pay order as the API leaves it: awaiting payment, or paid (listing sold). */
async function secureOrder(
  state: { paid: false; paymentDeadlineAt: Date } | { paid: true; values: Partial<OrderRow> },
): Promise<OrderRow> {
  const listing = await reservedListing();
  const buyerId = await user();
  const [conversation] = await db.primary
    .insert(conversations)
    .values({ listingId: listing.id, buyerId, sellerId, dealAcceptedAt: new Date() })
    .returning();
  if (conversation === undefined) throw new Error('no conversation');
  const deadline = state.paid ? new Date(Date.now() + 24 * HOUR) : state.paymentDeadlineAt;
  const [reservation] = await db.primary
    .insert(reservations)
    .values({
      listingId: listing.id,
      buyerId,
      negotiationId: null,
      source: 'buy_now',
      pricePaise: PRICE,
      expiresAt: deadline,
    })
    .returning();
  if (reservation === undefined) throw new Error('no reservation');
  const suffix = listing.id.replaceAll('-', '').slice(0, 14);
  const [order] = await db.primary
    .insert(orders)
    .values({
      listingId: listing.id,
      buyerId,
      sellerId,
      conversationId: conversation.id,
      reservationId: reservation.id,
      source: 'buy_now',
      method: 'secure_pay',
      status: 'awaiting_payment',
      pricePaise: PRICE,
      buyerFeePaise: FEE,
      totalPaise: PRICE + FEE,
      feeBps: 200,
      razorpayOrderId: `order_${suffix}`,
      paymentDeadlineAt: deadline,
    })
    .returning();
  if (order === undefined) throw new Error('no order');
  if (!state.paid) return order;

  const paidAt = new Date(Date.now() - 2 * HOUR);
  await db.primary
    .update(listings)
    .set({ status: 'sold', soldAt: paidAt })
    .where(eq(listings.id, listing.id));
  await db.primary
    .update(reservations)
    .set({ status: 'completed', endedAt: paidAt })
    .where(eq(reservations.id, reservation.id));
  const [paid] = await db.primary
    .update(orders)
    .set({
      status: 'paid',
      paidAt,
      razorpayPaymentId: `pay_${suffix}`,
      handoverDeadlineAt: new Date(paidAt.getTime() + 7 * 24 * HOUR),
      ...state.values,
    })
    .where(eq(orders.id, order.id))
    .returning();
  if (paid === undefined) throw new Error('no paid order');
  return paid;
}

async function orderOf(id: string): Promise<OrderRow> {
  const [row] = await db.primary.select().from(orders).where(eq(orders.id, id));
  if (row === undefined) throw new Error('gone');
  return row;
}

async function paymentEventKinds(orderId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ kind: paymentEvents.kind })
    .from(paymentEvents)
    .where(eq(paymentEvents.orderId, orderId));
  return rows.map((row) => row.kind);
}

async function orderEvents(orderId: string): Promise<string[]> {
  const rows = await db.primary
    .select({ type: outboxEvents.eventType })
    .from(outboxEvents)
    .where(and(eq(outboxEvents.aggregateType, 'order'), eq(outboxEvents.aggregateId, orderId)));
  return rows.map((row) => row.type);
}

describe('order timers', () => {
  it('releases the escrow after the release time and completes the order, once', async () => {
    const fake = fakeGateway();
    const order = await secureOrder({
      paid: true,
      values: {
        handedOverAt: new Date(Date.now() - HOUR),
        releaseAt: new Date(Date.now() - MINUTE),
      },
    });
    const service = timers(fake.gateway);

    await service.run();
    const completed = await orderOf(order.id);
    expect(completed.status).toBe('completed');
    expect(completed.releasedAt).not.toBeNull();
    expect(completed.razorpayTransferId).toBe(`trf_${order.razorpayPaymentId?.slice(4) ?? ''}`);
    expect(fake.calls.release).toEqual([completed.razorpayTransferId]);
    expect(await paymentEventKinds(order.id)).toEqual(['transfer_released']);
    expect(await orderEvents(order.id)).toEqual(['order.completed']);
    expect(chatMessages.map((event) => event.message.system?.code)).toEqual(['order.completed']);

    // A second run (or a redelivered job) changes nothing and calls Razorpay no more.
    await service.run();
    expect(fake.calls.release).toHaveLength(1);
    expect(await paymentEventKinds(order.id)).toEqual(['transfer_released']);
  });

  it('logs a failed release, keeps the order paid and retries only after the backoff', async () => {
    const fake = fakeGateway();
    fake.failReleases(
      new RazorpayError({
        statusCode: 502,
        code: 'SERVER_ERROR',
        description: 'Gateway timeout',
        retryable: true,
      }),
    );
    const order = await secureOrder({
      paid: true,
      values: {
        handedOverAt: new Date(Date.now() - HOUR),
        releaseAt: new Date(Date.now() - MINUTE),
      },
    });
    const service = timers(fake.gateway);

    await service.run();
    expect((await orderOf(order.id)).status).toBe('paid');
    expect(await paymentEventKinds(order.id)).toEqual(['transfer_failed']);
    // Within the first minute of backoff: not tried again.
    await service.run();
    expect(fake.calls.release).toHaveLength(1);
  });

  it('refunds in full when the seller never handed over, once; the listing stays sold', async () => {
    const fake = fakeGateway();
    const order = await secureOrder({
      paid: true,
      values: { handoverDeadlineAt: new Date(Date.now() - MINUTE) },
    });
    const service = timers(fake.gateway);

    await service.run();
    await service.run();
    const refunded = await orderOf(order.id);
    expect(refunded).toMatchObject({
      status: 'refunded',
      refundStatus: 'pending',
      refundId: `rfnd_${order.razorpayPaymentId?.slice(4) ?? ''}`,
    });
    expect(fake.calls.refund).toEqual([order.razorpayPaymentId]);
    expect(await paymentEventKinds(order.id)).toEqual(['refund_created']);
    expect(await orderEvents(order.id)).toEqual(['order.refunded']);
    const [listing] = await db.primary
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, order.listingId));
    expect(listing?.status).toBe('sold');
  });

  it('cancels an unpaid order at its payment deadline and makes the listing active again', async () => {
    const fake = fakeGateway();
    const order = await secureOrder({
      paid: false,
      paymentDeadlineAt: new Date(Date.now() - MINUTE),
    });
    const service = timers(fake.gateway);

    await service.run();
    await service.run();
    const cancelled = await orderOf(order.id);
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'payment_timeout' });
    const [reservation] = await db.primary
      .select({ status: reservations.status })
      .from(reservations)
      .where(eq(reservations.id, order.reservationId));
    expect(reservation?.status).toBe('expired');
    const [listing] = await db.primary
      .select({ status: listings.status })
      .from(listings)
      .where(eq(listings.id, order.listingId));
    expect(listing?.status).toBe('active');
    expect(await orderEvents(order.id)).toEqual(['order.cancelled']);
  });
});

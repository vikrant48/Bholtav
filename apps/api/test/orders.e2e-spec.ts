// Integration test: needs the PostgreSQL and Redis from docker-compose.yml. Razorpay is replaced by
// an in-memory gateway (test code only); signatures are real HMACs with test-only secrets.
import { randomUUID } from 'node:crypto';
import {
  and,
  eq,
  type Listing,
  listings,
  outboxEvents,
  paymentEvents,
  sellerPayoutAccounts,
  users,
} from '@bholtav/db';
import { checkoutSignature, webhookSignature } from '@bholtav/payments';
import {
  AuthErrorCode,
  type AuthSession,
  type CheckoutDetails,
  type CheckoutSession,
  type Order,
  type PurchaseOptions,
  type SupportTicket,
  type SupportTicketsPage,
} from '@bholtav/validation';
import type { LightMyRequestResponse } from 'fastify';
import { PAYMENT_GATEWAY } from '../src/payments/payments.module.js';
import { FakePaymentGateway } from './support/fake-payment-gateway.js';
import { authHeader, MeHarness } from './support/me-harness.js';

const KEY_SECRET = 'test-only-razorpay-key-secret';
const WEBHOOK_SECRET = 'test-only-razorpay-webhook-secret';
const ASKING = 1_500_000;
/** 2% buyer protection fee (the default setting). */
const TOTAL = 1_530_000;

const harness = new MeHarness('orders-test', '83700');
const gateway = new FakePaymentGateway();

beforeAll(async () => {
  await harness.start(
    {
      RAZORPAY_KEY_ID: gateway.keyId,
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    },
    (builder) => builder.overrideProvider(PAYMENT_GATEWAY).useValue(gateway),
  );
});

afterAll(async () => {
  await harness.stop();
});

// ---- Helpers ---------------------------------------------------------------------------------

function post(
  session: AuthSession | null,
  url: string,
  payload?: Record<string, unknown>,
  key: string = randomUUID(),
): Promise<LightMyRequestResponse> {
  return harness.app.inject({
    method: 'POST',
    url,
    headers: { ...(session === null ? {} : authHeader(session)), 'idempotency-key': key },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function ok<T>(
  response: LightMyRequestResponse | Promise<LightMyRequestResponse>,
  status = 200,
): Promise<T> {
  const answer = await response;
  expect(answer.statusCode, answer.body).toBe(status);
  return answer.json<T>();
}

async function get<T>(session: AuthSession, url: string): Promise<T> {
  return ok<T>(harness.app.inject({ method: 'GET', url, headers: authHeader(session) }));
}

function expectError(response: LightMyRequestResponse, status: number, code: string): void {
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json()).toMatchObject({ message: code });
}

/** A seller who offers Secure Pay (activated Route account), with a live ₹15,000 listing. */
async function securePayMarket(): Promise<{
  seller: AuthSession;
  buyer: AuthSession;
  listing: Listing;
}> {
  const seller = await harness.signIn();
  await harness.db.primary.insert(sellerPayoutAccounts).values({
    userId: seller.user.id,
    razorpayAccountId: `acc_E2E${seller.user.id.replaceAll('-', '').slice(0, 12)}`,
    razorpayStakeholderId: 'sth_E2E0000001',
    razorpayProductId: 'acc_prd_E2E0000001',
    status: 'activated',
    legalName: 'Test Seller',
    email: 'seller@example.com',
    panLast4: '234F',
    bankAccountLast4: '6789',
    ifsc: 'HDFC0001234',
    securePayEnabled: true,
  });
  const listing = await harness.listing(seller.user.id, { pricePaise: ASKING });
  const buyer = await harness.signIn();
  return { seller, buyer, listing };
}

function createOrder(
  buyer: AuthSession,
  listingId: string,
  method: 'meet_in_person' | 'secure_pay',
): Promise<Order> {
  return ok<Order>(post(buyer, '/v1/orders', { listingId, method }), 201);
}

/** Checkout link → checkout details, as the website checkout page does. */
async function openCheckout(
  buyer: AuthSession,
  orderId: string,
): Promise<{ token: string; details: CheckoutDetails }> {
  const session = await ok<CheckoutSession>(post(buyer, `/v1/orders/${orderId}/checkout-session`));
  expect(session.url).toBe(`/pay/${orderId}?token=${session.token}`);
  const details = await ok<CheckoutDetails>(
    harness.app.inject({ method: 'GET', url: `/v1/checkout/${session.token}` }),
  );
  return { token: session.token, details };
}

function verify(
  token: string,
  razorpayOrderId: string,
  razorpayPaymentId: string,
  signature = checkoutSignature(razorpayOrderId, razorpayPaymentId, KEY_SECRET),
): Promise<LightMyRequestResponse> {
  return post(null, `/v1/checkout/${token}/verify`, {
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature: signature,
  });
}

/** Delivers a signed Razorpay webhook. */
function webhook(
  event: string,
  payload: Record<string, unknown>,
  eventId: string = `evt_${randomUUID().replaceAll('-', '').slice(0, 14)}`,
): Promise<LightMyRequestResponse> {
  const raw = JSON.stringify({
    entity: 'event',
    account_id: 'acc_PLATFORM',
    event,
    contains: Object.keys(payload),
    payload: Object.fromEntries(Object.entries(payload).map(([key, entity]) => [key, { entity }])),
    created_at: Math.floor(Date.now() / 1000),
  });
  return harness.app.inject({
    method: 'POST',
    url: '/v1/webhooks/razorpay',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': webhookSignature(raw, WEBHOOK_SECRET),
      'x-razorpay-event-id': eventId,
    },
    payload: raw,
  });
}

async function paymentEventKinds(orderId: string): Promise<string[]> {
  const rows = await harness.db.primary
    .select({ kind: paymentEvents.kind })
    .from(paymentEvents)
    .where(eq(paymentEvents.orderId, orderId))
    .orderBy(paymentEvents.createdAt);
  return rows.map((row) => row.kind);
}

async function listingStatus(id: string): Promise<Listing['status'] | undefined> {
  const [row] = await harness.db.primary
    .select({ status: listings.status })
    .from(listings)
    .where(eq(listings.id, id));
  return row?.status;
}

/** A Secure Pay order paid through a `payment.captured` webhook. */
async function paidOrder(): Promise<{
  seller: AuthSession;
  buyer: AuthSession;
  listing: Listing;
  order: Order;
}> {
  const market = await securePayMarket();
  const created = await createOrder(market.buyer, market.listing.id, 'secure_pay');
  const { details } = await openCheckout(market.buyer, created.id);
  const payment = gateway.pay(details.razorpayOrderId);
  await ok(webhook('payment.captured', { payment }));
  const order = await get<Order>(market.buyer, `/v1/orders/${created.id}`);
  expect(order.status).toBe('paid');
  return { ...market, order };
}

// ---- Tests -----------------------------------------------------------------------------------

describe('Secure Pay: success', () => {
  it('Buy now → checkout → verify → paid (listing sold) → handed over → confirmed → released', async () => {
    const { seller, buyer, listing } = await securePayMarket();

    const options = await get<PurchaseOptions>(
      buyer,
      `/v1/listings/${listing.id}/purchase-options`,
    );
    expect(options).toMatchObject({
      buyNowAvailable: true,
      securePayAvailable: true,
      feeBps: 200,
      pricePaise: ASKING,
      buyerFeePaise: 30_000,
      totalPaise: TOTAL,
      reservedForYou: false,
    });

    const order = await createOrder(buyer, listing.id, 'secure_pay');
    expect(order).toMatchObject({
      role: 'buyer',
      method: 'secure_pay',
      source: 'buy_now',
      status: 'awaiting_payment',
      totalPaise: TOTAL,
      allowedActions: ['pay', 'cancel'],
    });
    expect(await listingStatus(listing.id)).toBe('reserved');

    const { token, details } = await openCheckout(buyer, order.id);
    expect(details).toMatchObject({
      orderId: order.id,
      keyId: gateway.keyId,
      amountPaise: TOTAL,
      currency: 'INR',
      status: 'awaiting_payment',
    });
    const payment = gateway.pay(details.razorpayOrderId);
    const paid = await ok<CheckoutDetails>(verify(token, details.razorpayOrderId, payment.id));
    expect(paid.status).toBe('paid');
    expect(await listingStatus(listing.id)).toBe('sold');

    const sellerView = await get<Order>(seller, `/v1/orders/${order.id}`);
    expect(sellerView).toMatchObject({
      role: 'seller',
      status: 'paid',
      allowedActions: ['mark_handed_over'],
    });
    expect(JSON.stringify(sellerView)).not.toContain(payment.id);

    const handed = await ok<Order>(post(seller, `/v1/orders/${order.id}/handed-over`));
    expect(handed.releaseAt).not.toBeNull();

    const done = await ok<Order>(post(buyer, `/v1/orders/${order.id}/confirm-received`));
    expect(done).toMatchObject({ status: 'completed', allowedActions: [] });
    expect(done.releasedAt).not.toBeNull();
    expect(gateway.released).toHaveLength(1);

    expect(await paymentEventKinds(order.id)).toEqual(
      expect.arrayContaining([
        'order_created',
        'payment_captured',
        'checkout_verified',
        'transfer_released',
      ]),
    );
  });
});

describe('Secure Pay: failure', () => {
  it('refuses a wrong checkout signature', async () => {
    const { buyer, listing } = await securePayMarket();
    const order = await createOrder(buyer, listing.id, 'secure_pay');
    const { token, details } = await openCheckout(buyer, order.id);
    const payment = gateway.pay(details.razorpayOrderId);

    const forged = await verify(token, details.razorpayOrderId, payment.id, 'a'.repeat(64));
    expectError(forged, 400, 'order.signature_invalid');
    expect(await paymentEventKinds(order.id)).toContain('checkout_verification_failed');
    expect((await get<Order>(buyer, `/v1/orders/${order.id}`)).status).toBe('awaiting_payment');
  });

  it('keeps the order awaiting payment after a failed payment (the buyer may retry)', async () => {
    const { buyer, listing } = await securePayMarket();
    const order = await createOrder(buyer, listing.id, 'secure_pay');
    const { details } = await openCheckout(buyer, order.id);
    const failed = gateway.pay(details.razorpayOrderId, { status: 'failed' });

    await ok(webhook('payment.failed', { payment: failed }));
    const after = await get<Order>(buyer, `/v1/orders/${order.id}`);
    expect(after).toMatchObject({ status: 'awaiting_payment', allowedActions: ['pay', 'cancel'] });
    expect(await paymentEventKinds(order.id)).toContain('payment_failed');
    const events = await harness.db.primary
      .select({ type: outboxEvents.eventType })
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.aggregateId, order.id),
          eq(outboxEvents.eventType, 'order.payment_failed'),
        ),
      );
    expect(events).toHaveLength(1);
  });

  it('rejects a webhook with a bad signature', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/v1/webhooks/razorpay',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'b'.repeat(64) },
      payload: JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {},
        created_at: 1,
      }),
    });
    expect(response.statusCode).toBe(401);
  });
});

describe('Secure Pay: refunds', () => {
  it('dispute → support resolves with a refund → refunded; the seller may relist', async () => {
    const { seller, buyer, listing, order } = await paidOrder();

    const disputed = await ok<Order>(
      post(buyer, `/v1/orders/${order.id}/dispute`, {
        reason: 'not_received',
        description: 'The seller never handed the phone over.',
      }),
    );
    expect(disputed.status).toBe('disputed');
    expect(disputed.openTicket).toMatchObject({ kind: 'order_dispute', status: 'open' });

    // A support agent: the role is read again when the session is refreshed.
    const agent = await harness.signIn();
    await harness.db.primary
      .update(users)
      .set({ role: 'admin' })
      .where(eq(users.id, agent.user.id));
    const admin = await ok<AuthSession>(
      harness.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        payload: { refreshToken: agent.refreshToken },
      }),
    );
    expectError(
      await harness.app.inject({
        method: 'GET',
        url: '/v1/admin/support-tickets',
        headers: authHeader(buyer),
      }),
      403,
      AuthErrorCode.Forbidden,
    );
    const open = await get<SupportTicketsPage>(admin, '/v1/admin/support-tickets?status=open');
    const ticket = open.items.find((item) => item.orderId === order.id);
    expect(ticket).toBeDefined();

    const resolved = await ok<SupportTicket>(
      post(admin, `/v1/admin/support-tickets/${ticket?.id ?? ''}/resolve`, {
        outcome: 'refund',
        note: 'No proof of hand-over.',
      }),
    );
    expect(resolved.status).toBe('resolved_refund');
    const refunded = await get<Order>(buyer, `/v1/orders/${order.id}`);
    expect(refunded).toMatchObject({ status: 'refunded', refundStatus: 'pending' });
    const refund = gateway.refunds.at(-1);
    expect(refund).toMatchObject({ amount: TOTAL });

    await ok(webhook('refund.processed', { refund: { ...refund, status: 'processed' } }));
    expect((await get<Order>(buyer, `/v1/orders/${order.id}`)).refundStatus).toBe('processed');
    expect(await paymentEventKinds(order.id)).toEqual(
      expect.arrayContaining(['refund_created', 'refund_processed']),
    );

    // A refund never relists by itself; the seller can.
    expect(await listingStatus(listing.id)).toBe('sold');
    await ok(post(seller, `/v1/listings/${listing.id}/relist`));
    expect(await listingStatus(listing.id)).toBe('active');
  });

  it('refunds a payment that arrives after the order was cancelled', async () => {
    const { buyer, listing } = await securePayMarket();
    const order = await createOrder(buyer, listing.id, 'secure_pay');
    const { details } = await openCheckout(buyer, order.id);
    const cancelled = await ok<Order>(post(buyer, `/v1/orders/${order.id}/cancel`));
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelReason: 'buyer' });
    expect(await listingStatus(listing.id)).toBe('active');

    const late = gateway.pay(details.razorpayOrderId);
    await ok(webhook('payment.captured', { payment: late }));
    const after = await get<Order>(buyer, `/v1/orders/${order.id}`);
    expect(after).toMatchObject({ status: 'cancelled', refundStatus: 'pending' });
    expect(gateway.refunds.at(-1)).toMatchObject({ payment_id: late.id, amount: TOTAL });
    expect(await paymentEventKinds(order.id)).toContain('late_payment_refunded');
    expect(await listingStatus(listing.id)).toBe('active');
  });
});

describe('Razorpay webhooks', () => {
  it('handles a duplicate delivery once', async () => {
    const { buyer, listing } = await securePayMarket();
    const order = await createOrder(buyer, listing.id, 'secure_pay');
    const { details } = await openCheckout(buyer, order.id);
    const payment = gateway.pay(details.razorpayOrderId);

    const eventId = 'evt_DUPLICATE0001';
    await ok(webhook('payment.captured', { payment }, eventId));
    await ok(webhook('payment.captured', { payment }, eventId));

    const kinds = await paymentEventKinds(order.id);
    expect(kinds.filter((kind) => kind === 'payment_captured')).toHaveLength(1);
    const received = await harness.db.primary
      .select({ id: paymentEvents.id })
      .from(paymentEvents)
      .where(
        and(eq(paymentEvents.razorpayEventId, eventId), eq(paymentEvents.kind, 'webhook_received')),
      );
    expect(received).toHaveLength(1);
    expect((await get<Order>(buyer, `/v1/orders/${order.id}`)).status).toBe('paid');
  });
});

describe('Meet in person', () => {
  it('completes when both sides mark it completed, and sells the listing', async () => {
    const seller = await harness.signIn();
    const listing = await harness.listing(seller.user.id, { pricePaise: ASKING });
    const buyer = await harness.signIn();

    const order = await createOrder(buyer, listing.id, 'meet_in_person');
    expect(order).toMatchObject({
      status: 'awaiting_meetup',
      buyerFeePaise: 0,
      totalPaise: ASKING,
      allowedActions: ['cancel', 'mark_completed'],
    });
    expect(order.meetupDeadlineAt).not.toBeNull();

    const marked = await ok<Order>(post(seller, `/v1/orders/${order.id}/mark-completed`));
    expect(marked.status).toBe('awaiting_meetup');
    expect(marked.autoCompleteAt).not.toBeNull();
    expect(await listingStatus(listing.id)).toBe('reserved');

    const done = await ok<Order>(post(buyer, `/v1/orders/${order.id}/mark-completed`));
    expect(done.status).toBe('completed');
    expect(await listingStatus(listing.id)).toBe('sold');
  });
});

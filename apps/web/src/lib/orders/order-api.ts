import {
  checkoutDetails,
  checkoutVerify,
  listingsRelist,
  ordersCancel,
  ordersCheckoutSession,
  ordersConfirmReceived,
  ordersCreate,
  ordersDispute,
  ordersGet,
  ordersHandedOver,
  ordersList,
  ordersMarkCompleted,
  ordersPurchaseOptions,
  ordersReportProblem,
  payoutAccountsCreate,
  payoutAccountsGet,
  payoutAccountsRefresh,
  payoutAccountsUpdate,
  type Client,
} from '@bholtav/api-client';
import type { DealMethod } from '@bholtav/shared-types';
import {
  OrderErrorCode,
  type CheckoutDetails,
  type CheckoutSession,
  type CreatePayoutAccountRequest,
  type DisputeRequest,
  type Order,
  type OrderPage,
  type OrderRole,
  type PayoutAccount,
  type PurchaseOptions,
  type VerifyPaymentRequest,
} from '@bholtav/validation';
import { apiError } from '@/lib/api-error';

/*
 * The order, checkout and payout endpoints (Step 17) as small calls that never throw:
 * `{ ok: true, data }` or `{ ok: false, key }` with the error code to translate. Every action sends
 * the caller's `Idempotency-Key`, so retrying the same action never acts twice.
 */

export type OrderResult<T> = { ok: true; data: T } | { ok: false; key: string };

async function call<T>(
  request: () => Promise<{ data?: T | undefined; error?: unknown }>,
): Promise<OrderResult<T>> {
  try {
    const { data, error } = await request();
    if (data === undefined) return { ok: false, key: apiError(error).key };
    return { ok: true, data };
  } catch (thrown) {
    return { ok: false, key: apiError(thrown).key };
  }
}

export function fetchPurchaseOptions(
  client: Client,
  listingId: string,
): Promise<OrderResult<PurchaseOptions>> {
  return call(() => ordersPurchaseOptions({ client, path: { id: listingId } }));
}

export function createOrder(
  client: Client,
  body: { listingId: string; method: DealMethod },
  idempotencyKey: string,
): Promise<OrderResult<Order>> {
  return call(() => ordersCreate({ client, headers: { 'Idempotency-Key': idempotencyKey }, body }));
}

export function fetchOrder(client: Client, orderId: string): Promise<OrderResult<Order>> {
  return call(() => ordersGet({ client, path: { id: orderId } }));
}

export function fetchOrders(
  client: Client,
  role: OrderRole,
  cursor: string | null,
  limit = 20,
): Promise<OrderResult<OrderPage>> {
  return call(() =>
    ordersList({
      client,
      query: { role, limit: String(limit), ...(cursor === null ? {} : { cursor }) },
    }),
  );
}

/** A short-lived link to the checkout page (`/pay/<orderId>?token=…`). */
export function startCheckout(
  client: Client,
  orderId: string,
  idempotencyKey: string,
): Promise<OrderResult<CheckoutSession>> {
  return call(() =>
    ordersCheckoutSession({
      client,
      path: { id: orderId },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  );
}

/** The order actions without a body (`pay` starts a checkout session instead). */
export type SimpleOrderAction =
  'mark_handed_over' | 'confirm_received' | 'mark_completed' | 'cancel';

export function runOrderAction(
  client: Client,
  orderId: string,
  action: SimpleOrderAction,
  idempotencyKey: string,
): Promise<OrderResult<Order>> {
  const base = { client, path: { id: orderId }, headers: { 'Idempotency-Key': idempotencyKey } };
  switch (action) {
    case 'mark_handed_over':
      return call(() => ordersHandedOver(base));
    case 'confirm_received':
      return call(() => ordersConfirmReceived(base));
    case 'mark_completed':
      return call(() => ordersMarkCompleted(base));
    case 'cancel':
      return call(() => ordersCancel(base));
  }
}

/** Opens a support ticket: `dispute` (Secure Pay) or `report_problem` (meet in person). */
export function openTicket(
  client: Client,
  orderId: string,
  action: 'dispute' | 'report_problem',
  body: DisputeRequest,
  idempotencyKey: string,
): Promise<OrderResult<Order>> {
  const base = {
    client,
    path: { id: orderId },
    headers: { 'Idempotency-Key': idempotencyKey },
    body,
  };
  return action === 'dispute'
    ? call(() => ordersDispute(base))
    : call(() => ordersReportProblem(base));
}

// ── Checkout page (public: works without a website session) ─────────────────

export function fetchCheckoutDetails(
  client: Client,
  token: string,
): Promise<OrderResult<CheckoutDetails>> {
  return call(() => checkoutDetails({ client, path: { token } }));
}

export function verifyCheckout(
  client: Client,
  token: string,
  body: VerifyPaymentRequest,
  idempotencyKey: string,
): Promise<OrderResult<CheckoutDetails>> {
  return call(() =>
    checkoutVerify({
      client,
      path: { token },
      headers: { 'Idempotency-Key': idempotencyKey },
      body,
    }),
  );
}

// ── Payout account (seller KYC for Secure Pay) ───────────────────────────────

/** The seller's payout account; `null` when none was set up yet (404 `payout.not_found`). */
export async function fetchPayoutAccount(
  client: Client,
): Promise<OrderResult<PayoutAccount | null>> {
  const result = await call(() => payoutAccountsGet({ client }));
  if (!result.ok && result.key === OrderErrorCode.PayoutNotFound) return { ok: true, data: null };
  return result;
}

/** Sends the KYC details (the full PAN and account number go to Razorpay, never stored). */
/**
 * POST /v1/me/payout-account: the KYC form. Also sends it again while Razorpay asks for details to
 * be clarified (Step 20, `canResubmitPayoutAccount`).
 */
export function createPayoutAccount(
  client: Client,
  body: CreatePayoutAccountRequest,
): Promise<OrderResult<PayoutAccount>> {
  return call(() => payoutAccountsCreate({ client, body }));
}

export function setSecurePayEnabled(
  client: Client,
  securePayEnabled: boolean,
): Promise<OrderResult<PayoutAccount>> {
  return call(() => payoutAccountsUpdate({ client, body: { securePayEnabled } }));
}

export function refreshPayoutAccount(client: Client): Promise<OrderResult<PayoutAccount>> {
  return call(() => payoutAccountsRefresh({ client }));
}

// ── Relist (a sold listing whose order ended refunded) ───────────────────────

export async function relistListing(client: Client, listingId: string): Promise<OrderResult<null>> {
  const result = await call(() => listingsRelist({ client, path: { id: listingId } }));
  return result.ok ? { ok: true, data: null } : result;
}

/** Pages of the seller's orders read to find relistable listings, at most. */
const MAX_SELLER_ORDER_PAGES = 3;

/**
 * Listings whose latest order ended refunded (the seller may relist them if they are sold), from
 * the seller's newest orders (up to MAX_SELLER_ORDER_PAGES pages of 100).
 */
export async function fetchRefundedListingIds(client: Client): Promise<ReadonlySet<string>> {
  const latest = new Map<string, Order['status']>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_SELLER_ORDER_PAGES; page += 1) {
    const result: OrderResult<OrderPage> = await fetchOrders(client, 'seller', cursor, 100);
    if (!result.ok) break;
    // Newest first: the first order seen per listing is its latest.
    for (const order of result.data.items) {
      if (!latest.has(order.listingId)) latest.set(order.listingId, order.status);
    }
    cursor = result.data.nextCursor;
    if (cursor === null) break;
  }
  return new Set(
    [...latest].filter(([, status]) => status === 'refunded').map(([listingId]) => listingId),
  );
}

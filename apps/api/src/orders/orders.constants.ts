import type { RateLimitRule } from '../rate-limit/rate-limiter.service.js';

/** Starting orders (Buy now / complete a purchase), per user. */
export const ORDER_CREATE_LIMIT = {
  limit: 20,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Order actions (handed over, confirm, dispute, mark completed, report, cancel, checkout), per user. */
export const ORDER_ACTION_LIMIT = {
  limit: 60,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Public checkout page reads, per IP (the token is the only credential). */
export const CHECKOUT_READ_LIMIT = {
  name: 'checkout.read',
  limit: 60,
  windowSeconds: 600,
} as const;

/** Public payment verification, per IP. */
export const CHECKOUT_VERIFY_LIMIT = {
  name: 'checkout.verify',
  limit: 20,
  windowSeconds: 600,
} as const;

/** Razorpay webhook deliveries, per IP (keeps invalid deliveries from flooding the log). */
export const RAZORPAY_WEBHOOK_LIMIT = {
  name: 'webhooks.razorpay',
  limit: 600,
  windowSeconds: 60,
} as const;

/** Creating / refreshing the payout account (Razorpay KYC calls), per user. */
export const PAYOUT_WRITE_LIMIT = {
  limit: 10,
  windowSeconds: 3600,
} as const satisfies RateLimitRule;

/** Idempotency scopes of the order endpoints (brief §4: idempotency keys on create-order, payments). */
export const OrderIdempotencyScope = {
  Create: 'orders.create',
  CheckoutSession: 'orders.checkout_session',
  Verify: 'checkout.verify',
  HandedOver: 'orders.handed_over',
  ConfirmReceived: 'orders.confirm_received',
  Dispute: 'orders.dispute',
  MarkCompleted: 'orders.mark_completed',
  ReportProblem: 'orders.report_problem',
  Cancel: 'orders.cancel',
} as const;
export type OrderIdempotencyScope =
  (typeof OrderIdempotencyScope)[keyof typeof OrderIdempotencyScope];

/** How long an order endpoint's idempotency key is kept. */
export const ORDER_KEY_TTL_SECONDS = 24 * 3600;

/** Redis key of a checkout token (only its SHA-256 is stored). */
export function checkoutTokenKey(tokenHash: string): string {
  return `checkout:${tokenHash}`;
}

/** Order responses are personal: never stored by any cache. */
export const NO_STORE = 'private, no-store';

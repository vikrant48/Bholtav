// Test helpers only: purchase options, orders and payout accounts.
import {
  NO_ORDER_REVIEW,
  type Order,
  type PayoutAccount,
  type PurchaseOptions,
} from '@bholtav/validation';
import { PUBLIC_LISTING_ID, SELLER_ID } from './buy-fixtures';
import { conversation } from './chat-fixtures';
import { uuid } from './sell-fixtures';

export const ORDER_ID = uuid(1700);

/** Buy now on an active listing at ₹35,000, Secure Pay available (2% fee). */
export function purchaseOptions(overrides: Partial<PurchaseOptions> = {}): PurchaseOptions {
  return {
    buyNowAvailable: true,
    reason: null,
    securePayAvailable: true,
    feeBps: 200,
    pricePaise: 3_500_000,
    buyerFeePaise: 70_000,
    totalPaise: 3_570_000,
    reservedForYou: false,
    openOrderId: null,
    ...overrides,
  };
}

/** A Secure Pay order the buyer has paid (the seller has not handed it over yet). */
export function order(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    listingId: PUBLIC_LISTING_ID,
    conversationId: conversation(1).id,
    listing: {
      id: PUBLIC_LISTING_ID,
      title: 'iPhone 13, 128 GB',
      slug: 'iphone-13-128-gb',
      thumbnailUrl: null,
    },
    role: 'buyer',
    method: 'secure_pay',
    source: 'buy_now',
    status: 'paid',
    pricePaise: 3_500_000,
    buyerFeePaise: 70_000,
    totalPaise: 3_570_000,
    otherUser: { id: SELLER_ID, displayName: 'Ravi' },
    paymentDeadlineAt: '2099-01-01T00:00:00.000Z',
    paidAt: '2026-12-20T09:00:00.000Z',
    handoverDeadlineAt: '2099-01-01T00:00:00.000Z',
    handedOverAt: null,
    releaseAt: null,
    releasedAt: null,
    buyerConfirmedAt: null,
    sellerMarkedCompletedAt: null,
    buyerMarkedCompletedAt: null,
    autoCompleteAt: null,
    meetupDeadlineAt: null,
    completedAt: null,
    refundedAt: null,
    cancelledAt: null,
    cancelReason: null,
    refundStatus: null,
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
    allowedActions: ['dispute'],
    openTicket: null,
    review: { ...NO_ORDER_REVIEW },
    ...overrides,
  };
}

/** A seller's payout account waiting for Razorpay. */
export function payoutAccount(overrides: Partial<PayoutAccount> = {}): PayoutAccount {
  return {
    status: 'under_review',
    legalName: 'Ravi Kumar',
    email: 'ravi@example.com',
    panLast4: '234F',
    bankAccountLast4: '6789',
    ifsc: 'HDFC0001234',
    securePayEnabled: false,
    requirements: [],
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    ...overrides,
  };
}

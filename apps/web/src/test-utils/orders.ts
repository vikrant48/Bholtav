// Test helper: order / checkout fixtures (Step 17). Amounts in paise: ₹35,000 + 2% = ₹35,700.
import type { CheckoutDetails, Order, PurchaseOptions } from '@bholtav/validation';
import { CONVERSATION_ID } from './chat';
import { PUBLIC_LISTING_ID } from './search';

export const ORDER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000a901';
export const SELLER_USER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000b002';
/** A well-formed checkout token (43 base64url characters). */
export const CHECKOUT_TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789ABC';

export function makePurchaseOptions(overrides: Partial<PurchaseOptions> = {}): PurchaseOptions {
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

export function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: ORDER_ID,
    listingId: PUBLIC_LISTING_ID,
    conversationId: CONVERSATION_ID,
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
    otherUser: { id: SELLER_USER_ID, displayName: 'Asha' },
    paymentDeadlineAt: '2099-12-25T10:00:00.000Z',
    paidAt: '2099-12-24T10:00:00.000Z',
    handoverDeadlineAt: '2099-12-31T10:00:00.000Z',
    handedOverAt: '2099-12-24T12:00:00.000Z',
    releaseAt: '2099-12-26T12:00:00.000Z',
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
    createdAt: '2099-12-24T09:00:00.000Z',
    updatedAt: '2099-12-24T12:00:00.000Z',
    allowedActions: ['confirm_received', 'dispute'],
    openTicket: null,
    review: { canReview: false, deadline: null, mine: null, theirs: null, waitingForOther: false },
    ...overrides,
  };
}

export function makeCheckoutDetails(overrides: Partial<CheckoutDetails> = {}): CheckoutDetails {
  return {
    orderId: ORDER_ID,
    razorpayOrderId: 'order_TEST1234567',
    keyId: 'rzp_test_public123',
    amountPaise: 3_570_000,
    currency: 'INR',
    listingTitle: 'iPhone 13, 128 GB',
    status: 'awaiting_payment',
    ...overrides,
  };
}

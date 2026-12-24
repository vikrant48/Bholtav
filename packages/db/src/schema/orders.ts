import type { DealMethod, OrderStatus } from '@bholtav/shared-types';
import type {
  OrderCancelReason,
  OrderSource,
  PaymentEventKind,
  PayoutAccountStatus,
  RefundStatus,
  SupportTicketKind,
  SupportTicketReason,
  SupportTicketStatus,
} from '@bholtav/validation';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { conversations } from './chat.js';
import { auditTimestamps, timestamptz, uuidV7PrimaryKey } from './columns.js';
import { listings } from './listings.js';
import { negotiations, reservations } from './offers.js';
import { users } from './users.js';

/*
 * Orders + payments (Step 17, brief §2 "After agreement", §8.3). Migration 0016_orders.
 *
 * - `seller_payout_accounts`: a seller's Razorpay Route linked account (KYC for Secure Pay). Only
 *   IDs, status and MASKED details: never the full PAN or bank account number.
 * - `orders`: one deal (Buy now or an accepted offer), meet in person or Secure Pay. Status machine
 *   enforced by the trigger `orders_check_transition`.
 * - `payment_events`: append-only log of everything that happened with money (sanitised).
 * - `support_tickets`: disputes and meetup problems, resolved by support (admin panel, Step 20).
 *
 * Razorpay webhook deliveries are deduplicated in `webhook_events` (provider `razorpay`).
 */

/** Statuses an order can still change from (at most one such order per listing). */
const OPEN_ORDER = sql.raw(`'awaiting_meetup', 'awaiting_payment', 'paid', 'disputed'`);

/** Item price bounds (whole rupees, like `listings_price_check`). */
const PRICE_MAX = sql.raw('10000000000');

/** A Razorpay ID (`order_…`, `pay_…`, `acc_…`): letters, digits and underscores. */
const RAZORPAY_ID = sql.raw(`'^[A-Za-z0-9_]{1,64}$'`);

/**
 * A seller's payout account for Secure Pay: a Razorpay Route linked account (+ stakeholder and
 * route product), created from the in-app KYC form (user decision). Owner only.
 *
 * Stored: Razorpay IDs, status, the fields Razorpay asks to clarify (no secrets), legal name,
 * email, the LAST 4 characters of the PAN and of the bank account number, and the IFSC. The full
 * PAN and account number are sent to Razorpay and never stored or logged.
 *
 * `secure_pay_enabled` is the seller's switch: buyers see Secure Pay only while it is on AND the
 * account is `activated`.
 */
export const sellerPayoutAccounts = pgTable(
  'seller_payout_accounts',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    razorpayAccountId: text('razorpay_account_id').unique('seller_payout_accounts_account_key'),
    razorpayStakeholderId: text('razorpay_stakeholder_id'),
    razorpayProductId: text('razorpay_product_id'),
    status: text('status').$type<PayoutAccountStatus>().notNull().default('created'),
    /** Fields Razorpay asks the seller to clarify: `[{ field, reason }]`. Never secrets. */
    requirements: jsonb('requirements').$type<{ field: string; reason: string | null }[]>(),
    legalName: text('legal_name').notNull(),
    email: text('email').notNull(),
    panLast4: char('pan_last4', { length: 4 }).notNull(),
    bankAccountLast4: char('bank_account_last4', { length: 4 }).notNull(),
    ifsc: text('ifsc').notNull(),
    securePayEnabled: boolean('secure_pay_enabled').notNull().default(false),
    ...auditTimestamps(),
  },
  (t) => [
    check(
      'seller_payout_accounts_status_check',
      sql`${t.status} IN ('created', 'under_review', 'needs_clarification', 'activated', 'suspended', 'rejected')`,
    ),
    check('seller_payout_accounts_pan_last4_check', sql`${t.panLast4} ~ '^[0-9]{3}[A-Z]$'`),
    check(
      'seller_payout_accounts_bank_account_last4_check',
      sql`${t.bankAccountLast4} ~ '^[0-9]{4}$'`,
    ),
    check('seller_payout_accounts_ifsc_check', sql`${t.ifsc} ~ '^[A-Z]{4}0[A-Z0-9]{6}$'`),
    check(
      'seller_payout_accounts_text_check',
      sql`char_length(${t.legalName}) BETWEEN 1 AND 120 AND char_length(${t.email}) BETWEEN 3 AND 254`,
    ),
    check(
      'seller_payout_accounts_razorpay_ids_check',
      sql`(${t.razorpayAccountId} IS NULL OR ${t.razorpayAccountId} ~ ${RAZORPAY_ID})
        AND (${t.razorpayStakeholderId} IS NULL OR ${t.razorpayStakeholderId} ~ ${RAZORPAY_ID})
        AND (${t.razorpayProductId} IS NULL OR ${t.razorpayProductId} ~ ${RAZORPAY_ID})`,
    ),
    check(
      'seller_payout_accounts_requirements_check',
      sql`${t.requirements} IS NULL OR jsonb_typeof(${t.requirements}) = 'array'`,
    ),
    // Admin payouts view (Step 20): accounts by status, newest first.
    index('seller_payout_accounts_status_created_at_idx').on(
      t.status,
      t.createdAt.desc(),
      t.userId.desc(),
    ),
  ],
);

export type SellerPayoutAccount = typeof sellerPayoutAccounts.$inferSelect;
export type NewSellerPayoutAccount = typeof sellerPayoutAccounts.$inferInsert;

/**
 * An order: one deal between a buyer and the seller of a listing, made from "Buy now" (asking
 * price, `negotiation_id` null) or from an accepted offer (agreed price), with the listing's
 * reservation (one order per reservation). Amounts in paise; `total = price + buyer fee` (fee only
 * for Secure Pay, `fee_bps` is the rate used).
 *
 * Checked by the database whatever the code does:
 * - transitions (trigger `orders_check_transition`, migration 0016): created `awaiting_meetup`
 *   (meet in person) or `awaiting_payment` (Secure Pay); awaiting_meetup → completed | cancelled;
 *   awaiting_payment → paid | cancelled; paid → completed | disputed | refunded; disputed →
 *   completed | refunded; completed, refunded, cancelled are final (only refund status, refund ID
 *   and transfer ID may still change). Listing, members, reservation, method and amounts never
 *   change;
 * - members: the seller is the listing's, buyer and listing are the reservation's, and the
 *   conversation is the chat of this listing and buyer (same trigger);
 * - status ↔ timestamps and method ↔ columns (CHECKs below);
 * - at most one open order per listing (partial unique index).
 */
export const orders = pgTable(
  'orders',
  {
    id: uuidV7PrimaryKey(),
    listingId: uuid('listing_id')
      .notNull()
      .references(() => listings.id),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => users.id),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id),
    /** The accepted negotiation (null for Buy now). */
    negotiationId: uuid('negotiation_id').references(() => negotiations.id),
    reservationId: uuid('reservation_id')
      .notNull()
      .unique('orders_reservation_key')
      .references(() => reservations.id),
    source: text('source').$type<OrderSource>().notNull(),
    method: text('method').$type<DealMethod>().notNull(),
    status: text('status').$type<OrderStatus>().notNull(),
    pricePaise: bigint('price_paise', { mode: 'number' }).notNull(),
    buyerFeePaise: bigint('buyer_fee_paise', { mode: 'number' }).notNull().default(0),
    totalPaise: bigint('total_paise', { mode: 'number' }).notNull(),
    /** Buyer protection fee rate used (basis points; 0 for meet in person). */
    feeBps: integer('fee_bps').notNull().default(0),
    razorpayOrderId: text('razorpay_order_id').unique('orders_razorpay_order_key'),
    razorpayPaymentId: text('razorpay_payment_id').unique('orders_razorpay_payment_key'),
    razorpayTransferId: text('razorpay_transfer_id'),
    refundId: text('refund_id'),
    refundStatus: text('refund_status').$type<RefundStatus>(),
    /** Secure Pay: the end of the reservation. */
    paymentDeadlineAt: timestamptz('payment_deadline_at'),
    paidAt: timestamptz('paid_at'),
    /** Secure Pay: paid + handover_days; no hand-over by then → full refund. */
    handoverDeadlineAt: timestamptz('handover_deadline_at'),
    handedOverAt: timestamptz('handed_over_at'),
    /** Secure Pay: when the worker releases the held transfer (unless disputed). */
    releaseAt: timestamptz('release_at'),
    releasedAt: timestamptz('released_at'),
    buyerConfirmedAt: timestamptz('buyer_confirmed_at'),
    sellerMarkedCompletedAt: timestamptz('seller_marked_completed_at'),
    buyerMarkedCompletedAt: timestamptz('buyer_marked_completed_at'),
    /** Meet in person: first mark + meetup_confirm_hours (null after a reported problem). */
    autoCompleteAt: timestamptz('auto_complete_at'),
    /** Meet in person: created + meetup_days; nobody marked by then → cancelled. */
    meetupDeadlineAt: timestamptz('meetup_deadline_at'),
    completedAt: timestamptz('completed_at'),
    refundedAt: timestamptz('refunded_at'),
    cancelledAt: timestamptz('cancelled_at'),
    cancelReason: text('cancel_reason').$type<OrderCancelReason>(),
    ...auditTimestamps(),
  },
  (t) => [
    // One open order per listing.
    uniqueIndex('orders_open_listing_key')
      .on(t.listingId)
      .where(sql`${t.status} IN (${OPEN_ORDER})`),
    // "My orders" (buying / selling), newest first.
    index('orders_buyer_created_at_idx').on(t.buyerId, t.createdAt.desc()),
    index('orders_seller_created_at_idx').on(t.sellerId, t.createdAt.desc()),
    // Worker timers.
    index('orders_payment_deadline_idx')
      .on(t.paymentDeadlineAt)
      .where(sql`${t.status} = 'awaiting_payment'`),
    index('orders_auto_complete_idx')
      .on(t.autoCompleteAt)
      .where(sql`${t.status} = 'awaiting_meetup' AND ${t.autoCompleteAt} IS NOT NULL`),
    index('orders_meetup_deadline_idx')
      .on(t.meetupDeadlineAt)
      .where(sql`${t.status} = 'awaiting_meetup'`),
    index('orders_release_idx')
      .on(t.releaseAt)
      .where(sql`${t.status} = 'paid' AND ${t.releaseAt} IS NOT NULL`),
    index('orders_handover_deadline_idx')
      .on(t.handoverDeadlineAt)
      .where(sql`${t.status} = 'paid' AND ${t.handedOverAt} IS NULL`),
    index('orders_listing_created_at_idx').on(t.listingId, t.createdAt.desc()),
    // Admin dashboard (Step 20): orders per day.
    index('orders_created_at_idx').on(t.createdAt),
    check(
      'orders_source_check',
      sql`${t.source} IN ('buy_now', 'offer')
        AND (${t.source} = 'offer') = (${t.negotiationId} IS NOT NULL)`,
    ),
    check('orders_method_check', sql`${t.method} IN ('meet_in_person', 'secure_pay')`),
    check(
      'orders_status_check',
      sql`${t.status} IN ('awaiting_meetup', 'awaiting_payment', 'paid', 'disputed', 'completed', 'refunded', 'cancelled')`,
    ),
    check(
      'orders_amounts_check',
      sql`${t.pricePaise} BETWEEN 100 AND ${PRICE_MAX} AND ${t.buyerFeePaise} >= 0
        AND ${t.totalPaise} = ${t.pricePaise} + ${t.buyerFeePaise}
        AND ${t.feeBps} BETWEEN 0 AND 10000`,
    ),
    // Meet in person is free and never touches Razorpay; Secure Pay never has meetup fields.
    check(
      'orders_method_fields_check',
      sql`CASE ${t.method}
        WHEN 'meet_in_person' THEN ${t.buyerFeePaise} = 0 AND ${t.feeBps} = 0
          AND ${t.status} IN ('awaiting_meetup', 'completed', 'cancelled')
          AND ${t.meetupDeadlineAt} IS NOT NULL AND ${t.paymentDeadlineAt} IS NULL
          AND ${t.razorpayOrderId} IS NULL AND ${t.razorpayPaymentId} IS NULL
          AND ${t.razorpayTransferId} IS NULL AND ${t.refundId} IS NULL AND ${t.refundStatus} IS NULL
        WHEN 'secure_pay' THEN ${t.status} <> 'awaiting_meetup'
          AND ${t.paymentDeadlineAt} IS NOT NULL AND ${t.meetupDeadlineAt} IS NULL
          AND ${t.sellerMarkedCompletedAt} IS NULL AND ${t.buyerMarkedCompletedAt} IS NULL
          AND ${t.autoCompleteAt} IS NULL
        ELSE false
      END`,
    ),
    // Paid (money captured) ⇔ a paid-or-later Secure Pay status; then the payment ID is known.
    check(
      'orders_paid_check',
      sql`(${t.method} = 'secure_pay' AND ${t.status} IN ('paid', 'disputed', 'completed', 'refunded'))
          = (${t.paidAt} IS NOT NULL)
        AND (${t.paidAt} IS NULL) = (${t.razorpayPaymentId} IS NULL)
        AND (${t.paidAt} IS NULL OR (${t.razorpayOrderId} IS NOT NULL AND ${t.handoverDeadlineAt} IS NOT NULL))
        AND (${t.handedOverAt} IS NULL OR ${t.paidAt} IS NOT NULL)
        AND (${t.buyerConfirmedAt} IS NULL OR ${t.paidAt} IS NOT NULL)
        AND (${t.releasedAt} IS NULL OR ${t.status} = 'completed')`,
    ),
    check(
      'orders_completed_check',
      sql`(${t.status} = 'completed') = (${t.completedAt} IS NOT NULL)`,
    ),
    check('orders_refunded_check', sql`(${t.status} = 'refunded') = (${t.refundedAt} IS NOT NULL)`),
    check(
      'orders_cancelled_check',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)
        AND (${t.status} = 'cancelled') = (${t.cancelReason} IS NOT NULL)
        AND (${t.cancelReason} IS NULL OR ${t.cancelReason} IN
          ('buyer', 'seller', 'payment_timeout', 'meetup_timeout', 'reservation_cancelled', 'listing_unavailable', 'support'))`,
    ),
    check(
      'orders_refund_status_check',
      sql`${t.refundStatus} IS NULL OR ${t.refundStatus} IN ('pending', 'processed', 'failed')`,
    ),
    check(
      'orders_razorpay_ids_check',
      sql`(${t.razorpayOrderId} IS NULL OR ${t.razorpayOrderId} ~ ${RAZORPAY_ID})
        AND (${t.razorpayPaymentId} IS NULL OR ${t.razorpayPaymentId} ~ ${RAZORPAY_ID})
        AND (${t.razorpayTransferId} IS NULL OR ${t.razorpayTransferId} ~ ${RAZORPAY_ID})
        AND (${t.refundId} IS NULL OR ${t.refundId} ~ ${RAZORPAY_ID})`,
    ),
    check('orders_members_check', sql`${t.buyerId} <> ${t.sellerId}`),
  ],
);

export type OrderRow = typeof orders.$inferSelect;
export type NewOrderRow = typeof orders.$inferInsert;

/**
 * Append-only log of payment activity (trigger `payment_events_append_only` refuses UPDATE and
 * DELETE). `details` is SANITISED (`sanitizeRazorpayPayload` in @bholtav/payments): never card
 * numbers or card details, UPI IDs (VPA), email, phone/contact, bank account or PAN.
 */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: uuidV7PrimaryKey(),
    orderId: uuid('order_id').references(() => orders.id),
    userId: uuid('user_id').references(() => users.id),
    provider: text('provider').notNull().default('razorpay'),
    kind: text('kind').$type<PaymentEventKind>().notNull(),
    razorpayEventId: text('razorpay_event_id'),
    razorpayOrderId: text('razorpay_order_id'),
    razorpayPaymentId: text('razorpay_payment_id'),
    razorpayRefundId: text('razorpay_refund_id'),
    razorpayTransferId: text('razorpay_transfer_id'),
    amountPaise: bigint('amount_paise', { mode: 'number' }),
    status: text('status'),
    errorCode: text('error_code'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('payment_events_order_created_at_idx').on(t.orderId, t.createdAt),
    index('payment_events_razorpay_payment_idx').on(t.razorpayPaymentId),
    // Admin payouts view (Step 20): failed releases and refunds, newest first.
    index('payment_events_failures_idx')
      .on(t.createdAt.desc(), t.id.desc())
      .where(sql`${t.kind} IN ('transfer_failed', 'refund_failed')`),
    check('payment_events_provider_check', sql`${t.provider} IN ('razorpay')`),
    check(
      'payment_events_kind_check',
      sql`${t.kind} IN ('order_created', 'checkout_verified', 'checkout_verification_failed',
        'payment_authorized', 'payment_captured', 'payment_failed', 'refund_created',
        'refund_processed', 'refund_failed', 'transfer_created', 'transfer_released',
        'transfer_failed', 'account_created', 'account_status_changed', 'webhook_received',
        'webhook_rejected', 'late_payment_refunded', 'amount_mismatch')`,
    ),
    check('payment_events_details_check', sql`jsonb_typeof(${t.details}) = 'object'`),
    check(
      'payment_events_text_check',
      sql`(${t.status} IS NULL OR char_length(${t.status}) <= 64)
        AND (${t.errorCode} IS NULL OR char_length(${t.errorCode}) <= 128)`,
    ),
  ],
);

export type PaymentEvent = typeof paymentEvents.$inferSelect;
export type NewPaymentEvent = typeof paymentEvents.$inferInsert;

/**
 * A support ticket: a Secure Pay dispute (`order_dispute`, opened by the buyer; the order is
 * `disputed`) or a meet-in-person problem (`meetup_problem`, stops the auto-complete). At most one
 * open (`open` / `in_review`) ticket per order. Resolved by a moderator or admin (admin panel,
 * Step 20): a dispute with `resolved_refund` / `resolved_release`, a meetup problem with
 * `resolved_complete` (order completed, listing sold) / `resolved_cancel` (order cancelled,
 * listing active again).
 */
export const supportTickets = pgTable(
  'support_tickets',
  {
    id: uuidV7PrimaryKey(),
    orderId: uuid('order_id').references(() => orders.id),
    openedBy: uuid('opened_by')
      .notNull()
      .references(() => users.id),
    kind: text('kind').$type<SupportTicketKind>().notNull(),
    reason: text('reason').$type<SupportTicketReason>().notNull(),
    description: text('description').notNull(),
    status: text('status').$type<SupportTicketStatus>().notNull().default('open'),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by').references(() => users.id),
    resolvedAt: timestamptz('resolved_at'),
    ...auditTimestamps(),
  },
  (t) => [
    uniqueIndex('support_tickets_open_order_key')
      .on(t.orderId)
      .where(sql`${t.status} IN ('open', 'in_review')`),
    index('support_tickets_status_created_at_idx').on(t.status, t.createdAt),
    index('support_tickets_opened_by_idx').on(t.openedBy),
    check('support_tickets_kind_check', sql`${t.kind} IN ('order_dispute', 'meetup_problem')`),
    check(
      'support_tickets_reason_check',
      sql`${t.reason} IN ('not_received', 'not_as_described', 'damaged', 'seller_unresponsive', 'other')`,
    ),
    check(
      'support_tickets_status_check',
      sql`${t.status} IN ('open', 'in_review', 'resolved_refund', 'resolved_release', 'resolved_complete', 'resolved_cancel', 'closed')`,
    ),
    check(
      'support_tickets_description_check',
      sql`char_length(${t.description}) BETWEEN 10 AND 2000`,
    ),
    check(
      'support_tickets_resolution_check',
      sql`(${t.status} IN ('open', 'in_review')) = (${t.resolvedAt} IS NULL)
        AND (${t.resolutionNote} IS NULL OR char_length(${t.resolutionNote}) BETWEEN 1 AND 2000)`,
    ),
  ],
);

export type SupportTicketRow = typeof supportTickets.$inferSelect;
export type NewSupportTicketRow = typeof supportTickets.$inferInsert;

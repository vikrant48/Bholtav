import {
  DEAL_METHODS,
  type DealMethod,
  ORDER_STATUSES,
  type OrderStatus,
} from '@bholtav/shared-types';
import { z } from 'zod';
import { emailSchema } from './email.js';
import { ValidationMessage, type ValidationMessageKey } from './messages.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';
import { orderReviewStateSchema } from './reviews.js';

/*
 * Orders + payments (Step 17, brief §2 "After agreement", §8.3).
 *
 * An order is created from "Buy now" (at the asking price) or from the listing's reservation of an
 * accepted offer (at the agreed price). Two methods:
 *
 * - Meet in person (free): `awaiting_meetup` → `completed` when both sides mark it completed (or
 *   `meetup_confirm_hours` after the first mark, unless the other side reports a problem), or
 *   `cancelled` (either side; nobody marked it within `meetup_days`).
 * - Secure Pay (Razorpay Route escrow, buyer protection fee): `awaiting_payment` → `paid` (money
 *   held) → the seller marks "handed over" → the buyer confirms received, or the money is released
 *   automatically `escrow_auto_release_hours` later → `completed`. The buyer can open a dispute
 *   before the release (`disputed` → support resolves: `refunded` or `completed`). No hand-over
 *   within `handover_days` after payment → full refund. Not paid before the reservation ends →
 *   `cancelled`.
 *
 * Pure rules (no database, no clock: the caller passes `now`, from the database clock on the
 * server). The API and the worker apply them under row locks; the database trigger
 * `orders_check_transition` enforces the same status transitions whatever the code does.
 *
 * Never in any payload: the hidden minimum price, an exact location, phone numbers, the seller's
 * PAN or bank account number, or the buyer's payment instrument (card, UPI ID, bank).
 */

const timestampSchema = z.iso.datetime({ offset: true });

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const BPS_PER_UNIT = 10_000;

/** How an order was started. */
export const ORDER_SOURCES = ['buy_now', 'offer'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

/** A member's side of an order. */
export const ORDER_ROLES = ['buyer', 'seller'] as const;
export type OrderRole = (typeof ORDER_ROLES)[number];

/** Who changes an order: a member, the system (worker, webhooks) or support (admin panel). */
export type OrderActor = OrderRole | 'system' | 'admin';

/** Open orders: at most one per listing (partial unique index). Every other status is final. */
export const OPEN_ORDER_STATUSES = [
  'awaiting_meetup',
  'awaiting_payment',
  'paid',
  'disputed',
] as const satisfies readonly OrderStatus[];
export type OpenOrderStatus = (typeof OPEN_ORDER_STATUSES)[number];

/** Why an order was cancelled (`orders.cancel_reason`). */
export const ORDER_CANCEL_REASONS = [
  'buyer',
  'seller',
  'payment_timeout',
  'meetup_timeout',
  'reservation_cancelled',
  'listing_unavailable',
  /** Support resolved a meetup problem by cancelling the order (Step 20). */
  'support',
] as const;
export type OrderCancelReason = (typeof ORDER_CANCEL_REASONS)[number];

/** State of a refund at Razorpay (`orders.refund_status`). */
export const REFUND_STATUSES = ['pending', 'processed', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * What a member can do (endpoints `POST /v1/orders/{id}/<action>`; `pay` starts a checkout
 * session):
 * - `pay`: buyer, Secure Pay, awaiting_payment, before the payment deadline;
 * - `cancel`: meet in person: either side before completion; Secure Pay: either side while
 *   awaiting_payment;
 * - `mark_handed_over`: seller, paid, once;
 * - `confirm_received`: buyer, paid, once;
 * - `dispute`: buyer, paid, before the money is released (also before the hand-over);
 * - `mark_completed`: either side, awaiting_meetup, once per side (the second mark completes);
 * - `report_problem`: the side that has not marked, after the other side marked (stops the
 *   auto-complete and opens a support ticket).
 */
export const ORDER_ACTIONS = [
  'pay',
  'cancel',
  'mark_handed_over',
  'confirm_received',
  'dispute',
  'mark_completed',
  'report_problem',
] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/**
 * What `Order.allowedActions` can contain: the member actions plus `review` (Step 18: the caller
 * may rate the completed order, `POST /v1/orders/{id}/review`; not an order transition).
 */
export const ORDER_VIEW_ACTIONS = [...ORDER_ACTIONS, 'review'] as const;
export type OrderViewAction = (typeof ORDER_VIEW_ACTIONS)[number];

/**
 * What the system (worker, webhooks) or support does to an order:
 * - `mark_paid`: the payment was captured (verify or webhook) → paid;
 * - `expire_payment`: not paid by the payment deadline → cancelled (payment_timeout);
 * - `auto_complete`: meetup, the confirm window after the first mark passed → completed;
 * - `expire_meetup`: meetup, nobody marked by the meetup deadline → cancelled (meetup_timeout);
 * - `complete_release`: the escrowed money WAS released (release time passed, or the buyer
 *   confirmed) → completed. Call it after the transfer release succeeded;
 * - `handover_timeout`: paid, never handed over by the hand-over deadline → refunded;
 * - `cancel_reservation`: the Step 15 reservation was cancelled → cancelled (reservation_cancelled);
 * - `resolve_refund` / `resolve_release` (admin): a dispute resolved → refunded / completed;
 * - `resolve_complete` / `resolve_cancel` (admin, Step 20): a meetup problem resolved → completed
 *   (listing sold) / cancelled (`support`, listing active again).
 */
export const ORDER_SYSTEM_EVENTS = [
  'mark_paid',
  'expire_payment',
  'auto_complete',
  'expire_meetup',
  'complete_release',
  'handover_timeout',
  'cancel_reservation',
  'resolve_refund',
  'resolve_release',
  'resolve_complete',
  'resolve_cancel',
] as const;
export type OrderSystemEvent = (typeof ORDER_SYSTEM_EVENTS)[number];

export type OrderTransitionAction = OrderAction | OrderSystemEvent;

/** Error codes of the order, checkout, payout and support endpoints. Clients translate them. */
export const OrderErrorCode = {
  /** No such order, or the caller is not its buyer or seller. */
  NotFound: 'order.not_found',
  /** The order is not in a state that allows this. */
  InvalidState: 'order.invalid_state',
  /** The caller's side cannot do this (e.g. a seller confirming receipt). */
  NotAllowed: 'order.not_allowed',
  /** The listing cannot be bought (not active, or not reserved for the caller). */
  ListingUnavailable: 'order.listing_unavailable',
  /** The listing is reserved for another buyer. */
  ListingReserved: 'order.listing_reserved',
  /** The listing already has an open order. */
  AlreadyOpen: 'order.already_open',
  /** A seller cannot buy their own listing. */
  OwnListing: 'order.own_listing',
  /** The seller does not offer Secure Pay (or payments are not configured). */
  SecurePayUnavailable: 'order.secure_pay_unavailable',
  /** The payment deadline (end of the reservation) has passed. */
  PaymentDeadlinePassed: 'order.payment_deadline_passed',
  /** The Razorpay checkout signature does not match. */
  SignatureInvalid: 'order.signature_invalid',
  /** The payment does not belong to this order, or its amount / currency / status is wrong. */
  PaymentMismatch: 'order.payment_mismatch',
  /** The checkout link is unknown, expired or for another order. */
  CheckoutTokenInvalid: 'order.checkout_token_invalid',
  /** A listing can be relisted only when it was sold and its order ended refunded. */
  RelistNotAllowed: 'order.relist_not_allowed',
  /** The account has open orders (finish or cancel them before deleting the account). */
  OpenOrdersExist: 'order.open_orders_exist',
  /** Razorpay keys are not configured: Secure Pay is not available. */
  PaymentsUnavailable: 'payments.unavailable',
  /** Razorpay refused the seller's details (PAN, bank account, address…). */
  PayoutInvalidDetails: 'payout.invalid_details',
  /** The seller already has a payout account. */
  PayoutAlreadyExists: 'payout.already_exists',
  /** The payout account is not activated yet (Secure Pay cannot be switched on). */
  PayoutNotActivated: 'payout.not_activated',
  /** No payout account yet. */
  PayoutNotFound: 'payout.not_found',
  /** Razorpay did not answer or failed. */
  PayoutProviderError: 'payout.provider_error',
  /** The order already has an open support ticket. */
  SupportTicketOpen: 'support.ticket_open',
  /** No such support ticket (admin). */
  SupportTicketNotFound: 'support.ticket_not_found',
} as const;
export type OrderErrorCode = (typeof OrderErrorCode)[keyof typeof OrderErrorCode];

// ── Settings, amounts, deadlines ─────────────────────────────────────────────

/** The configurable order numbers (`marketplace_settings`, brief §8.3, §8.4, user decisions). */
export const orderSettingsSchema = z
  .object({
    /** Secure Pay buyer protection fee, in basis points (200 = 2%). */
    buyerProtectionFeeBps: z.number().int().min(0).max(BPS_PER_UNIT),
    /** Hours after "handed over" before the money is released automatically. */
    escrowAutoReleaseHours: z.number().int().min(1),
    /** Days after payment for the seller to mark "handed over" (else a full refund). */
    handoverDays: z.number().int().min(1),
    /** Meet in person: hours the other side has to confirm after the first mark. */
    meetupConfirmHours: z.number().int().min(1),
    /** Meet in person: days after the order before it is cancelled if nobody marked it. */
    meetupDays: z.number().int().min(1),
  })
  .meta({ id: 'OrderSettings' });
export type OrderSettings = z.output<typeof orderSettingsSchema>;

/**
 * The Secure Pay buyer protection fee: `feeBps` basis points of the price, rounded half up to the
 * paisa. Paid by the buyer on top of the price (brief §8.3).
 */
export function buyerProtectionFeePaise(pricePaise: number, feeBps: number): number {
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) throw new RangeError('pricePaise');
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > BPS_PER_UNIT)
    throw new RangeError('feeBps');
  return Math.floor((pricePaise * feeBps + BPS_PER_UNIT / 2) / BPS_PER_UNIT);
}

/** The amounts of an order. Meet in person is free (no fee, `feeBps` 0). */
export interface OrderTotals {
  readonly pricePaise: number;
  readonly buyerFeePaise: number;
  readonly totalPaise: number;
  /** The fee rate used (snapshot stored on the order). */
  readonly feeBps: number;
}

export function orderTotals(pricePaise: number, method: DealMethod, feeBps: number): OrderTotals {
  const rate = method === 'secure_pay' ? feeBps : 0;
  const buyerFeePaise = buyerProtectionFeePaise(pricePaise, rate);
  return { pricePaise, buyerFeePaise, totalPaise: pricePaise + buyerFeePaise, feeBps: rate };
}

function addMs(from: Date, ms: number): Date {
  return new Date(from.getTime() + ms);
}

/** Meet in person: the order is cancelled if nobody marked it completed by then. */
export function meetupDeadlineAt(createdAt: Date, settings: OrderSettings): Date {
  return addMs(createdAt, settings.meetupDays * DAY_MS);
}

// ── State machine ────────────────────────────────────────────────────────────

/** A point in time as stored (Date) or sent (ISO string); null when not set. */
export type OrderInstant = Date | string | null;

/** What the state machine needs to know about an order. */
export interface OrderState {
  readonly method: DealMethod;
  readonly status: OrderStatus;
  readonly paymentDeadlineAt: OrderInstant;
  readonly paidAt: OrderInstant;
  readonly handoverDeadlineAt: OrderInstant;
  readonly handedOverAt: OrderInstant;
  readonly releaseAt: OrderInstant;
  readonly releasedAt: OrderInstant;
  readonly buyerConfirmedAt: OrderInstant;
  readonly sellerMarkedCompletedAt: OrderInstant;
  readonly buyerMarkedCompletedAt: OrderInstant;
  readonly autoCompleteAt: OrderInstant;
  readonly meetupDeadlineAt: OrderInstant;
}

/** The order timestamps a transition may write (column names in camelCase). */
export type OrderTimestampField =
  | 'paidAt'
  | 'handoverDeadlineAt'
  | 'handedOverAt'
  | 'releaseAt'
  | 'releasedAt'
  | 'buyerConfirmedAt'
  | 'sellerMarkedCompletedAt'
  | 'buyerMarkedCompletedAt'
  | 'autoCompleteAt'
  | 'completedAt'
  | 'refundedAt'
  | 'cancelledAt';

/**
 * Side effects the caller must carry out in the same transaction (or, for Razorpay calls, as
 * described):
 * - `mark_listing_sold`: listing → sold, reservation completed, other negotiations declined and
 *   backup buyers notified (the Step 15 sold path);
 * - `release_listing`: reservation ended (cancelled / expired), listing → active again, backup
 *   buyers notified (like a reservation end);
 * - `release_escrow`: release the held Route transfer to the seller (`confirm_received`: try now,
 *   the worker retries from `release_at`; `resolve_release`: before committing);
 * - `refund_payment`: refund the payment in full, including the fee (refund status `pending`);
 * - `open_ticket`: open a support ticket (`dispute`: order_dispute; `report_problem`:
 *   meetup_problem);
 * - `start_checkout`: `pay` changes nothing; it allows a checkout session.
 */
export const ORDER_EFFECTS = [
  'mark_listing_sold',
  'release_listing',
  'release_escrow',
  'refund_payment',
  'open_ticket',
  'start_checkout',
] as const;
export type OrderEffect = (typeof ORDER_EFFECTS)[number];

/** The writes a valid action leads to. */
export interface OrderTransition {
  readonly status: OrderStatus;
  /** Timestamps to write (null clears one, e.g. the auto-complete after a reported problem). */
  readonly set: Readonly<Partial<Record<OrderTimestampField, Date | null>>>;
  /** Set iff the new status is `cancelled`. */
  readonly cancelReason: OrderCancelReason | null;
  readonly effects: readonly OrderEffect[];
}

export type OrderTransitionResult =
  | { readonly ok: true; readonly transition: OrderTransition }
  | { readonly ok: false; readonly code: OrderErrorCode };

function time(value: OrderInstant): number | null {
  if (value === null) return null;
  return typeof value === 'string' ? Date.parse(value) : value.getTime();
}

/** Whether a deadline is set and has passed (`at <= now`). */
function passed(at: OrderInstant, now: Date): boolean {
  const ms = time(at);
  return ms !== null && ms <= now.getTime();
}

const isSystemEvent = (action: OrderTransitionAction): action is OrderSystemEvent =>
  (ORDER_SYSTEM_EVENTS as readonly string[]).includes(action);

/** Whether this kind of actor may ever take this action (else `order.not_allowed`). */
function actorMayTake(action: OrderTransitionAction, actor: OrderActor): boolean {
  if (isSystemEvent(action)) {
    return action === 'resolve_refund' ||
      action === 'resolve_release' ||
      action === 'resolve_complete' ||
      action === 'resolve_cancel'
      ? actor === 'admin'
      : actor === 'system';
  }
  switch (action) {
    case 'pay':
    case 'confirm_received':
    case 'dispute':
      return actor === 'buyer';
    case 'mark_handed_over':
      return actor === 'seller';
    case 'cancel':
    case 'mark_completed':
    case 'report_problem':
      return actor === 'buyer' || actor === 'seller';
  }
}

function ok(
  status: OrderStatus,
  set: OrderTransition['set'] = {},
  effects: readonly OrderEffect[] = [],
  cancelReason: OrderCancelReason | null = null,
): OrderTransitionResult {
  return { ok: true, transition: { status, set, cancelReason, effects } };
}

function fail(code: OrderErrorCode): OrderTransitionResult {
  return { ok: false, code };
}

/**
 * The order state machine. Checked first: an actor that can never take the action →
 * `order.not_allowed`; then the order's method, status and timestamps → `order.invalid_state`
 * (`order.payment_deadline_passed` for `pay` after the deadline). `settings` is only used to
 * compute new deadlines.
 *
 * | status           | buyer                               | seller            | system / admin          |
 * |------------------|-------------------------------------|-------------------|-------------------------|
 * | awaiting_meetup  | mark_completed, report_problem,     | same as buyer     | auto_complete,          |
 * |                  | cancel                              |                   | expire_meetup,          |
 * |                  |                                     |                   | cancel_reservation,     |
 * |                  |                                     |                   | resolve_complete/cancel |
 * | awaiting_payment | pay, cancel                         | cancel            | mark_paid,              |
 * |                  |                                     |                   | expire_payment,         |
 * |                  |                                     |                   | cancel_reservation      |
 * | paid             | confirm_received, dispute           | mark_handed_over  | complete_release,       |
 * |                  |                                     |                   | handover_timeout,       |
 * |                  |                                     |                   | resolve_refund/release  |
 * | disputed         | –                                   | –                 | resolve_refund/release  |
 * | final            | –                                   | –                 | –                       |
 */
export function orderTransition(
  order: OrderState,
  action: OrderTransitionAction,
  actor: OrderActor,
  now: Date,
  settings: OrderSettings,
): OrderTransitionResult {
  if (!actorMayTake(action, actor)) return fail(OrderErrorCode.NotAllowed);
  const meetup = order.method === 'meet_in_person';
  const invalid = fail(OrderErrorCode.InvalidState);

  switch (action) {
    // ── Member actions ──
    case 'pay':
      if (meetup || order.status !== 'awaiting_payment') return invalid;
      if (passed(order.paymentDeadlineAt, now)) return fail(OrderErrorCode.PaymentDeadlinePassed);
      return ok(order.status, {}, ['start_checkout']);

    case 'cancel': {
      const open = meetup
        ? order.status === 'awaiting_meetup'
        : order.status === 'awaiting_payment';
      if (!open) return invalid;
      const reason: OrderCancelReason = actor === 'seller' ? 'seller' : 'buyer';
      return ok(
        'cancelled',
        { cancelledAt: now, autoCompleteAt: null },
        ['release_listing'],
        reason,
      );
    }

    case 'mark_handed_over':
      if (meetup || order.status !== 'paid') return invalid;
      if (order.handedOverAt !== null || order.buyerConfirmedAt !== null) return invalid;
      return ok('paid', {
        handedOverAt: now,
        releaseAt: addMs(now, settings.escrowAutoReleaseHours * HOUR_MS),
      });

    case 'confirm_received':
      if (meetup || order.status !== 'paid' || order.buyerConfirmedAt !== null) return invalid;
      return ok('paid', { buyerConfirmedAt: now, releaseAt: now }, ['release_escrow']);

    case 'dispute':
      if (meetup || order.status !== 'paid') return invalid;
      if (order.buyerConfirmedAt !== null || order.releasedAt !== null) return invalid;
      if (passed(order.releaseAt, now)) return invalid;
      return ok('disputed', { releaseAt: null }, ['open_ticket']);

    case 'mark_completed': {
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      const own = actor === 'seller' ? order.sellerMarkedCompletedAt : order.buyerMarkedCompletedAt;
      const other =
        actor === 'seller' ? order.buyerMarkedCompletedAt : order.sellerMarkedCompletedAt;
      if (own !== null) return invalid;
      const mark: OrderTimestampField =
        actor === 'seller' ? 'sellerMarkedCompletedAt' : 'buyerMarkedCompletedAt';
      if (other !== null) {
        return ok('completed', { [mark]: now, completedAt: now, autoCompleteAt: null }, [
          'mark_listing_sold',
        ]);
      }
      return ok('awaiting_meetup', {
        [mark]: now,
        autoCompleteAt: addMs(now, settings.meetupConfirmHours * HOUR_MS),
      });
    }

    case 'report_problem': {
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      const own = actor === 'seller' ? order.sellerMarkedCompletedAt : order.buyerMarkedCompletedAt;
      const other =
        actor === 'seller' ? order.buyerMarkedCompletedAt : order.sellerMarkedCompletedAt;
      if (own !== null || other === null || order.autoCompleteAt === null) return invalid;
      return ok('awaiting_meetup', { autoCompleteAt: null }, ['open_ticket']);
    }

    // ── System events ──
    case 'mark_paid':
      if (meetup || order.status !== 'awaiting_payment') return invalid;
      return ok(
        'paid',
        { paidAt: now, handoverDeadlineAt: addMs(now, settings.handoverDays * DAY_MS) },
        ['mark_listing_sold'],
      );

    case 'expire_payment':
      if (meetup || order.status !== 'awaiting_payment') return invalid;
      if (!passed(order.paymentDeadlineAt, now)) return invalid;
      return ok('cancelled', { cancelledAt: now }, ['release_listing'], 'payment_timeout');

    case 'auto_complete':
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      if (!passed(order.autoCompleteAt, now)) return invalid;
      return ok('completed', { completedAt: now, autoCompleteAt: null }, ['mark_listing_sold']);

    case 'expire_meetup':
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      if (order.sellerMarkedCompletedAt !== null || order.buyerMarkedCompletedAt !== null) {
        return invalid;
      }
      if (!passed(order.meetupDeadlineAt, now)) return invalid;
      return ok('cancelled', { cancelledAt: now }, ['release_listing'], 'meetup_timeout');

    case 'complete_release':
      if (meetup || order.status !== 'paid' || !passed(order.releaseAt, now)) return invalid;
      return ok('completed', { releasedAt: now, completedAt: now });

    case 'handover_timeout':
      if (meetup || order.status !== 'paid') return invalid;
      if (order.handedOverAt !== null || order.buyerConfirmedAt !== null) return invalid;
      if (!passed(order.handoverDeadlineAt, now)) return invalid;
      return ok('refunded', { refundedAt: now, releaseAt: null }, ['refund_payment']);

    case 'cancel_reservation': {
      const open = meetup
        ? order.status === 'awaiting_meetup'
        : order.status === 'awaiting_payment';
      if (!open) return invalid;
      return ok(
        'cancelled',
        { cancelledAt: now, autoCompleteAt: null },
        ['release_listing'],
        'reservation_cancelled',
      );
    }

    case 'resolve_refund':
      if (meetup || (order.status !== 'paid' && order.status !== 'disputed')) return invalid;
      if (order.releasedAt !== null) return invalid;
      return ok('refunded', { refundedAt: now, releaseAt: null }, ['refund_payment']);

    case 'resolve_release':
      if (meetup || (order.status !== 'paid' && order.status !== 'disputed')) return invalid;
      if (order.releasedAt !== null) return invalid;
      return ok('completed', { releasedAt: now, completedAt: now }, ['release_escrow']);

    case 'resolve_complete':
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      return ok('completed', { completedAt: now, autoCompleteAt: null }, ['mark_listing_sold']);

    case 'resolve_cancel':
      if (!meetup || order.status !== 'awaiting_meetup') return invalid;
      return ok(
        'cancelled',
        { cancelledAt: now, autoCompleteAt: null },
        ['release_listing'],
        'support',
      );
  }
}

/** Settings are only used for new deadlines; checking whether an action is allowed needs none. */
const CHECK_ONLY_SETTINGS: OrderSettings = {
  buyerProtectionFeeBps: 0,
  escrowAutoReleaseHours: 1,
  handoverDays: 1,
  meetupConfirmHours: 1,
  meetupDays: 1,
};

/**
 * The actions a member can take now (`Order.allowedActions`, shown as buttons). Exactly the member
 * actions `orderTransition` accepts.
 */
export function allowedOrderActions(order: OrderState, role: OrderRole, now: Date): OrderAction[] {
  return ORDER_ACTIONS.filter(
    (action) => orderTransition(order, action, role, now, CHECK_ONLY_SETTINGS).ok,
  );
}

/** `Order.allowedActions`: the member actions, plus `review` when the caller may rate the order. */
export function orderViewActions(
  actions: readonly OrderAction[],
  canReview: boolean,
): OrderViewAction[] {
  return canReview ? [...actions, 'review'] : [...actions];
}

/** Whether an order status is open (not final). */
export function isOpenOrderStatus(status: OrderStatus): status is OpenOrderStatus {
  return (OPEN_ORDER_STATUSES as readonly string[]).includes(status);
}

/** The in-app path of an order screen (website and mobile app). */
export function orderPath(orderId: string): string {
  return `/orders/${orderId}`;
}

/** The website checkout page for an order and its checkout token (no website session needed). */
export function checkoutPath(orderId: string, token: string): string {
  return `/pay/${orderId}?token=${encodeURIComponent(token)}`;
}

// ── Support tickets ──────────────────────────────────────────────────────────

export const SUPPORT_TICKET_KINDS = ['order_dispute', 'meetup_problem'] as const;
export type SupportTicketKind = (typeof SUPPORT_TICKET_KINDS)[number];

export const SUPPORT_TICKET_REASONS = [
  'not_received',
  'not_as_described',
  'damaged',
  'seller_unresponsive',
  'other',
] as const;
export type SupportTicketReason = (typeof SUPPORT_TICKET_REASONS)[number];

export const SUPPORT_TICKET_STATUSES = [
  'open',
  'in_review',
  'resolved_refund',
  'resolved_release',
  'resolved_complete',
  'resolved_cancel',
  'closed',
] as const;
export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

/** Tickets that block a new one on the same order. */
export const OPEN_SUPPORT_TICKET_STATUSES = ['open', 'in_review'] as const;

/**
 * How support resolves a ticket (`POST /v1/admin/support-tickets/{id}/resolve`):
 * - order disputes (Secure Pay): `refund` (full refund, fee included) or `release` (escrow paid to
 *   the seller);
 * - meetup problems (meet in person, Step 20): `complete` (order completed, listing sold) or
 *   `cancel` (order cancelled, listing active again).
 */
export const TICKET_OUTCOMES = ['refund', 'release', 'complete', 'cancel'] as const;
export type TicketOutcome = (typeof TICKET_OUTCOMES)[number];

/** The outcomes each ticket kind allows. */
export const TICKET_OUTCOMES_BY_KIND: Readonly<
  Record<SupportTicketKind, readonly TicketOutcome[]>
> = {
  order_dispute: ['refund', 'release'],
  meetup_problem: ['complete', 'cancel'],
};

/** The ticket status and the order event of each outcome. */
export const TICKET_OUTCOME_EFFECTS: Readonly<
  Record<TicketOutcome, { readonly status: SupportTicketStatus; readonly event: OrderSystemEvent }>
> = {
  refund: { status: 'resolved_refund', event: 'resolve_refund' },
  release: { status: 'resolved_release', event: 'resolve_release' },
  complete: { status: 'resolved_complete', event: 'resolve_complete' },
  cancel: { status: 'resolved_cancel', event: 'resolve_cancel' },
};

/** Whether an outcome fits a ticket kind (else `order.invalid_state`). */
export function isTicketOutcomeAllowed(kind: SupportTicketKind, outcome: TicketOutcome): boolean {
  return TICKET_OUTCOMES_BY_KIND[kind].includes(outcome);
}

export const MIN_TICKET_DESCRIPTION_LENGTH = 10;
export const MAX_TICKET_DESCRIPTION_LENGTH = 2000;
export const MAX_RESOLUTION_NOTE_LENGTH = 2000;

// ── Payout accounts (seller KYC for Secure Pay) ──────────────────────────────

/** Status of a seller's Razorpay Route linked account (`seller_payout_accounts.status`). */
export const PAYOUT_ACCOUNT_STATUSES = [
  'created',
  'under_review',
  'needs_clarification',
  'activated',
  'suspended',
  'rejected',
] as const;
export type PayoutAccountStatus = (typeof PAYOUT_ACCOUNT_STATUSES)[number];

/** PAN: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F). */
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
/** IFSC: 4 letters, a zero, 6 letters or digits (e.g. HDFC0001234). */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** Indian bank account numbers: 9 to 18 digits. */
export const BANK_ACCOUNT_PATTERN = /^[0-9]{9,18}$/;
/** Indian PIN code: 6 digits, not starting with 0. */
export const POSTAL_CODE_PATTERN = /^[1-9][0-9]{5}$/;

/**
 * Whether the seller may send the KYC form again (`POST /v1/me/payout-account`, Step 20): only while
 * Razorpay asks for details to be clarified.
 */
export function canResubmitPayoutAccount(status: PayoutAccountStatus): boolean {
  return status === 'needs_clarification';
}

/** The last 4 characters of a PAN or account number: the only part ever stored or shown. */
export function lastFour(value: string): string {
  return value.slice(-4);
}

// ── Payment events log ───────────────────────────────────────────────────────

/** Kinds of `payment_events` rows (append-only log of everything that happened with money). */
export const PAYMENT_EVENT_KINDS = [
  'order_created',
  'checkout_verified',
  'checkout_verification_failed',
  'payment_authorized',
  'payment_captured',
  'payment_failed',
  'refund_created',
  'refund_processed',
  'refund_failed',
  'transfer_created',
  'transfer_released',
  'transfer_failed',
  'account_created',
  'account_status_changed',
  'webhook_received',
  'webhook_rejected',
  'late_payment_refunded',
  'amount_mismatch',
] as const;
export type PaymentEventKind = (typeof PAYMENT_EVENT_KINDS)[number];

// ── Request schemas ──────────────────────────────────────────────────────────

const uuidField = z.uuid({ error: ValidationMessage.Invalid });

/** POST /v1/orders (`Idempotency-Key` header required). */
export const createOrderSchema = z
  .strictObject(
    {
      listingId: uuidField,
      method: z.enum(DEAL_METHODS, { error: ValidationMessage.EnumInvalid }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'CreateOrderRequest' });
export type CreateOrderRequest = z.output<typeof createOrderSchema>;

/** Bodies of the order actions without fields (handed-over, confirm-received, mark-completed, cancel). */
export const orderActionSchema = z
  .strictObject({}, { error: ValidationMessage.Invalid })
  .meta({ id: 'OrderActionRequest' });
export type OrderActionRequest = z.output<typeof orderActionSchema>;

const ticketDescriptionSchema = z
  .string({ error: ValidationMessage.Invalid })
  .trim()
  .min(MIN_TICKET_DESCRIPTION_LENGTH, { error: ValidationMessage.TicketDescriptionTooShort })
  .max(MAX_TICKET_DESCRIPTION_LENGTH, { error: ValidationMessage.TicketDescriptionTooLong });

const ticketShape = {
  reason: z.enum(SUPPORT_TICKET_REASONS, { error: ValidationMessage.EnumInvalid }),
  description: ticketDescriptionSchema,
};

/** POST /v1/orders/{id}/dispute (buyer, Secure Pay, before the money is released). */
export const disputeSchema = z
  .strictObject(ticketShape, { error: ValidationMessage.Invalid })
  .meta({ id: 'DisputeRequest' });
export type DisputeRequest = z.output<typeof disputeSchema>;

/** POST /v1/orders/{id}/report-problem (meet in person, after the other side marked completed). */
export const reportProblemSchema = z
  .strictObject(ticketShape, { error: ValidationMessage.Invalid })
  .meta({ id: 'ReportProblemRequest' });
export type ReportProblemRequest = z.output<typeof reportProblemSchema>;

/** A checkout token: 32 random bytes, base64url without padding (43 characters). */
export const checkoutTokenSchema = z
  .string({ error: ValidationMessage.Invalid })
  .regex(/^[A-Za-z0-9_-]{43}$/, { error: ValidationMessage.Invalid });

/** POST /v1/checkout/{token}/verify: what Razorpay Checkout hands to its success handler. */
export const verifyPaymentSchema = z
  .strictObject(
    {
      razorpayOrderId: z
        .string({ error: ValidationMessage.Invalid })
        .regex(/^order_[A-Za-z0-9]{6,40}$/, { error: ValidationMessage.Invalid }),
      razorpayPaymentId: z
        .string({ error: ValidationMessage.Invalid })
        .regex(/^pay_[A-Za-z0-9]{6,40}$/, { error: ValidationMessage.Invalid }),
      razorpaySignature: z
        .string({ error: ValidationMessage.Invalid })
        .regex(/^[a-f0-9]{64}$/, { error: ValidationMessage.Invalid }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'VerifyPaymentRequest' });
export type VerifyPaymentRequest = z.output<typeof verifyPaymentSchema>;

const MAX_PAYOUT_TEXT = 120;

function payoutText(message: ValidationMessageKey, min = 2) {
  return z
    .string({ error: message })
    .trim()
    .min(min, { error: message })
    .max(MAX_PAYOUT_TEXT, { error: message });
}

function upperPattern(pattern: RegExp, message: ValidationMessageKey) {
  return z.string({ error: message }).trim().toUpperCase().regex(pattern, { error: message });
}

/**
 * POST /v1/me/payout-account: the seller's KYC for Secure Pay (user decision: in-app form, sent to
 * the Razorpay Route API). The full PAN and bank account number are passed to Razorpay only; the
 * server stores and returns the last 4 characters.
 */
export const createPayoutAccountSchema = z
  .strictObject(
    {
      legalName: payoutText(ValidationMessage.PayoutLegalNameInvalid),
      email: emailSchema,
      pan: upperPattern(PAN_PATTERN, ValidationMessage.PayoutPanInvalid),
      addressLine1: payoutText(ValidationMessage.PayoutAddressInvalid, 3),
      addressLine2: payoutText(ValidationMessage.PayoutAddressInvalid, 1).optional(),
      city: payoutText(ValidationMessage.PayoutCityInvalid),
      state: payoutText(ValidationMessage.PayoutStateInvalid),
      postalCode: z
        .string({ error: ValidationMessage.PayoutPostalCodeInvalid })
        .trim()
        .regex(POSTAL_CODE_PATTERN, { error: ValidationMessage.PayoutPostalCodeInvalid }),
      bankAccountNumber: z
        .string({ error: ValidationMessage.PayoutBankAccountInvalid })
        .trim()
        .regex(BANK_ACCOUNT_PATTERN, { error: ValidationMessage.PayoutBankAccountInvalid }),
      ifsc: upperPattern(IFSC_PATTERN, ValidationMessage.PayoutIfscInvalid),
      beneficiaryName: payoutText(ValidationMessage.PayoutBeneficiaryInvalid),
      acceptTerms: z.literal(true, { error: ValidationMessage.PayoutTermsRequired }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'CreatePayoutAccountRequest' });
export type CreatePayoutAccountRequest = z.output<typeof createPayoutAccountSchema>;
export type CreatePayoutAccountInput = z.input<typeof createPayoutAccountSchema>;

/** PATCH /v1/me/payout-account: the seller's Secure Pay switch (only when activated). */
export const updatePayoutSettingsSchema = z
  .strictObject(
    { securePayEnabled: z.boolean({ error: ValidationMessage.Invalid }) },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'UpdatePayoutSettingsRequest' });
export type UpdatePayoutSettingsRequest = z.output<typeof updatePayoutSettingsSchema>;

/** POST /v1/admin/support-tickets/{id}/resolve (moderator, admin). */
export const resolveTicketSchema = z
  .strictObject(
    {
      outcome: z.enum(TICKET_OUTCOMES, { error: ValidationMessage.EnumInvalid }),
      note: z
        .string({ error: ValidationMessage.TicketNoteInvalid })
        .trim()
        .min(1, { error: ValidationMessage.TicketNoteInvalid })
        .max(MAX_RESOLUTION_NOTE_LENGTH, { error: ValidationMessage.TicketNoteInvalid }),
    },
    { error: ValidationMessage.Invalid },
  )
  .meta({ id: 'ResolveTicketRequest' });
export type ResolveTicketRequest = z.output<typeof resolveTicketSchema>;

/** GET /v1/me/orders query: `role` (buyer by default), cursor, limit. */
export const ordersQuerySchema = paginationQuerySchema.extend({
  role: z.enum(ORDER_ROLES, { error: ValidationMessage.EnumInvalid }).default('buyer'),
});
export type OrdersQuery = z.output<typeof ordersQuerySchema>;

/** GET /v1/admin/support-tickets query. */
export const supportTicketsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(SUPPORT_TICKET_STATUSES, { error: ValidationMessage.EnumInvalid }).optional(),
});
export type SupportTicketsQuery = z.output<typeof supportTicketsQuerySchema>;

// ── Response schemas ─────────────────────────────────────────────────────────

const paiseSchema = z.number().int().nonnegative();
const optionalTimestamp = timestampSchema.nullable();

/** A support ticket as its order's members see it. */
export const orderTicketSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(SUPPORT_TICKET_KINDS),
    status: z.enum(SUPPORT_TICKET_STATUSES),
  })
  .meta({ id: 'OrderTicket' });
export type OrderTicket = z.output<typeof orderTicketSchema>;

/**
 * An order as one of its members sees it (each gets their own view: `role`, `allowedActions`).
 * Never the other side's phone number, payment instrument or payout details.
 */
export const orderSchema = z
  .object({
    id: z.uuid(),
    listingId: z.uuid(),
    conversationId: z.uuid(),
    listing: z.object({
      id: z.uuid(),
      title: z.string(),
      slug: z.string(),
      /** Thumbnail of the cover photo (public CDN). */
      thumbnailUrl: z.url().nullable(),
    }),
    /** The caller's side. */
    role: z.enum(ORDER_ROLES),
    method: z.enum(DEAL_METHODS),
    source: z.enum(ORDER_SOURCES),
    status: z.enum(ORDER_STATUSES),
    /** The agreed price (what the seller receives). */
    pricePaise: z.number().int().positive(),
    /** Secure Pay buyer protection fee (0 for meet in person). */
    buyerFeePaise: paiseSchema,
    /** What the buyer pays: price + fee. */
    totalPaise: z.number().int().positive(),
    /** The other member: public profile only (null name: deleted account). */
    otherUser: z.object({ id: z.uuid(), displayName: z.string().nullable() }),
    /** Secure Pay: pay before this (the end of the reservation). */
    paymentDeadlineAt: optionalTimestamp,
    paidAt: optionalTimestamp,
    /** Secure Pay: the seller must mark "handed over" before this, else a full refund. */
    handoverDeadlineAt: optionalTimestamp,
    handedOverAt: optionalTimestamp,
    /** Secure Pay: when the money is released to the seller unless disputed. */
    releaseAt: optionalTimestamp,
    releasedAt: optionalTimestamp,
    buyerConfirmedAt: optionalTimestamp,
    sellerMarkedCompletedAt: optionalTimestamp,
    buyerMarkedCompletedAt: optionalTimestamp,
    /** Meet in person: completes automatically then (after one side marked it completed). */
    autoCompleteAt: optionalTimestamp,
    /** Meet in person: cancelled then if nobody marked it completed. */
    meetupDeadlineAt: optionalTimestamp,
    completedAt: optionalTimestamp,
    refundedAt: optionalTimestamp,
    cancelledAt: optionalTimestamp,
    cancelReason: z.enum(ORDER_CANCEL_REASONS).nullable(),
    refundStatus: z.enum(REFUND_STATUSES).nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    /** What the caller can do now (`allowedOrderActions`, plus `review`: `orderViewActions`). */
    allowedActions: z.array(z.enum(ORDER_VIEW_ACTIONS)),
    /** The order's open (or latest) support ticket. */
    openTicket: orderTicketSchema.nullable(),
    /** Ratings of this order (Step 18; double-blind: the other side's only once visible). */
    review: orderReviewStateSchema,
  })
  .meta({ id: 'Order' });
export type Order = z.output<typeof orderSchema>;

/** GET /v1/me/orders: newest first. */
export const orderPageSchema = cursorPageSchema(orderSchema).meta({ id: 'OrdersPage' });
export type OrderPage = z.output<typeof orderPageSchema>;

/** GET /v1/listings/{id}/purchase-options: what the caller can do to buy a listing. */
export const purchaseOptionsSchema = z
  .object({
    /** The caller can start an order now (Buy now, or complete the purchase of their reservation). */
    buyNowAvailable: z.boolean(),
    /** Why not (an `order.*` code), when `buyNowAvailable` is false. */
    reason: z.enum(OrderErrorCode).nullable(),
    /** The seller offers Secure Pay and payments are configured. */
    securePayAvailable: z.boolean(),
    /** Buyer protection fee rate (basis points). */
    feeBps: z.number().int().min(0).max(BPS_PER_UNIT),
    /** The asking price, or the agreed price of the caller's reservation. */
    pricePaise: z.number().int().positive(),
    /** Secure Pay fee and total for this price (meet in person: the price only, no fee). */
    buyerFeePaise: paiseSchema,
    totalPaise: z.number().int().positive(),
    /** The listing is reserved for the caller (show "Complete purchase"). */
    reservedForYou: z.boolean(),
    /** The caller's open order on this listing, if any. */
    openOrderId: z.uuid().nullable(),
  })
  .meta({ id: 'PurchaseOptions' });
export type PurchaseOptions = z.output<typeof purchaseOptionsSchema>;

/** POST /v1/orders/{id}/checkout-session: a short-lived link to the website checkout page. */
export const checkoutSessionSchema = z
  .object({
    token: z.string(),
    expiresAt: timestampSchema,
    /** `/pay/<orderId>?token=…` on the website (`checkoutPath`). */
    url: z.string().regex(/^\/pay\/[0-9a-f-]{36}\?token=[A-Za-z0-9_-]+$/),
  })
  .meta({ id: 'CheckoutSession' });
export type CheckoutSession = z.output<typeof checkoutSessionSchema>;

/** GET /v1/checkout/{token} (public): what the checkout page needs to open Razorpay Checkout. */
export const checkoutDetailsSchema = z
  .object({
    orderId: z.uuid(),
    razorpayOrderId: z.string(),
    /** The public Razorpay key ID (never the secret). */
    keyId: z.string(),
    amountPaise: z.number().int().positive(),
    currency: z.literal('INR'),
    listingTitle: z.string(),
    status: z.enum(ORDER_STATUSES),
  })
  .meta({ id: 'CheckoutDetails' });
export type CheckoutDetails = z.output<typeof checkoutDetailsSchema>;

/** The seller's payout account (owner only). Only the last 4 characters of the PAN and account. */
export const payoutAccountSchema = z
  .object({
    status: z.enum(PAYOUT_ACCOUNT_STATUSES),
    legalName: z.string(),
    email: z.string(),
    panLast4: z.string(),
    bankAccountLast4: z.string(),
    ifsc: z.string(),
    /** The seller's switch; effective only while `status` is `activated`. */
    securePayEnabled: z.boolean(),
    /** Fields Razorpay asks the seller to clarify (`needs_clarification`). */
    requirements: z.array(z.object({ field: z.string(), reason: z.string().nullable() })),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'PayoutAccount' });
export type PayoutAccount = z.output<typeof payoutAccountSchema>;

/** A support ticket in the admin panel (moderator, admin). */
export const supportTicketSchema = z
  .object({
    id: z.uuid(),
    orderId: z.uuid().nullable(),
    openedBy: z.uuid(),
    kind: z.enum(SUPPORT_TICKET_KINDS),
    reason: z.enum(SUPPORT_TICKET_REASONS),
    description: z.string(),
    status: z.enum(SUPPORT_TICKET_STATUSES),
    resolutionNote: z.string().nullable(),
    resolvedBy: z.uuid().nullable(),
    resolvedAt: optionalTimestamp,
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
  })
  .meta({ id: 'SupportTicket' });
export type SupportTicket = z.output<typeof supportTicketSchema>;

export const supportTicketsPageSchema = cursorPageSchema(supportTicketSchema).meta({
  id: 'SupportTicketsPage',
});
export type SupportTicketsPage = z.output<typeof supportTicketsPageSchema>;

/** `data` of an order system message in a chat (`chat.system.order.*`). */
export const orderSystemDataSchema = z.object({ orderId: z.uuid() });
export type OrderSystemData = z.output<typeof orderSystemDataSchema>;

import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueOfferEvent,
  ListingOutboxEvent,
  type Negotiation,
  OfferOutboxEvent,
  OrderOutboxEvent,
  type OrderRow,
  type SellerPayoutAccount,
  type Tx,
} from '@bholtav/db';
import {
  type CheckoutSession,
  checkoutPath,
  type CreateOrderRequest,
  type DisputeRequest,
  isExpired,
  ListingErrorCode,
  meetupDeadlineAt,
  negotiationTransition,
  type Order,
  type OrderAction,
  OrderErrorCode,
  type OrderPage,
  type OrderRole,
  type OrdersQuery,
  orderTotals,
  orderTransition,
  type PurchaseOptions,
  type ReportProblemRequest,
  reservationExpiresAt,
  ValidationMessage,
} from '@bholtav/validation';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { ENV, type Env } from '../config/env.js';
import { isPublicListing } from '../listings/saved-listing.view.js';
import { BlocksService } from '../moderation/blocks.service.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { ReviewsService } from '../reviews/reviews.service.js';
import { CheckoutTokens } from './checkout-tokens.js';
import { type LockedOrder, type OrderEffects, OrderLifecycle } from './order-lifecycle.service.js';
import { OrderPaymentsService } from './order-payments.service.js';
import {
  ORDER_ACTION_LIMIT,
  ORDER_CREATE_LIMIT,
  OrderIdempotencyScope,
} from './orders.constants.js';
import { orderError, providerError } from './orders.errors.js';
import { orderRole, toOrderView } from './orders.view.js';

interface StoredOrderResponse {
  readonly orderId: string;
}

function isStoredOrder(value: unknown): value is StoredOrderResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { orderId?: unknown }).orderId === 'string'
  );
}

/** Whether the seller's payout account lets buyers use Secure Pay (activated + switched on). */
export function offersSecurePay(account: SellerPayoutAccount | undefined): boolean {
  return (
    account !== undefined &&
    account.status === 'activated' &&
    account.securePayEnabled &&
    account.razorpayAccountId !== null
  );
}

function decodeCursor(cursor: string | undefined): TimeKeyset | null {
  if (cursor === undefined) return null;
  const after = timeKeysetCursor.decode(cursor);
  if (after === null) {
    throw createValidationException([
      { message: ValidationMessage.CursorInvalid, path: ['cursor'] },
    ]);
  }
  return after;
}

/** The member actions with a body-less or ticket body, and their idempotency scope. */
type MemberAction = Exclude<OrderAction, 'pay'>;

const ACTION_SCOPES: Record<MemberAction, OrderIdempotencyScope> = {
  cancel: OrderIdempotencyScope.Cancel,
  mark_handed_over: OrderIdempotencyScope.HandedOver,
  confirm_received: OrderIdempotencyScope.ConfirmReceived,
  dispute: OrderIdempotencyScope.Dispute,
  mark_completed: OrderIdempotencyScope.MarkCompleted,
  report_problem: OrderIdempotencyScope.ReportProblem,
};

const ACTION_PATHS: Record<MemberAction, string> = {
  cancel: 'cancel',
  mark_handed_over: 'handed-over',
  confirm_received: 'confirm-received',
  dispute: 'dispute',
  mark_completed: 'mark-completed',
  report_problem: 'report-problem',
};

/**
 * Orders (brief §2 "After agreement", §8.3; Step 17): "Buy now" at the asking price or the
 * completion of an accepted offer, by meeting in person (free) or with Secure Pay (Razorpay Route
 * escrow, buyer protection fee). Members only (404 for anyone else); every change runs in one
 * transaction with listing → (negotiation) → reservation → order locked, checked against the pure
 * state machine (`orderTransition`) and the database trigger.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly lifecycle: OrderLifecycle,
    private readonly payments: OrderPaymentsService,
    private readonly settings: MarketplaceSettingsService,
    private readonly tokens: CheckoutTokens,
    private readonly reviews: ReviewsService,
    @Inject(ENV) private readonly env: Env,
    private readonly blocks: BlocksService,
  ) {}

  private get orders() {
    return this.lifecycle.orders;
  }

  private get offers() {
    return this.lifecycle.offers;
  }

  // ---- Reads -----------------------------------------------------------------------------------

  /** `GET /v1/listings/{id}/purchase-options`: what the caller can do to buy the listing. */
  async purchaseOptions(userId: string, listingId: string): Promise<PurchaseOptions> {
    const primary = this.orders.primary;
    const listing = await this.offers.findListing(primary, listingId);
    if (
      listing === undefined ||
      listing.pricePaise === null ||
      !isPublicListing({ status: listing.status, sellerStatus: listing.sellerStatus })
    ) {
      throw new NotFoundException(ListingErrorCode.NotFound);
    }
    const [reservation, openOrder, payout, settings] = await Promise.all([
      this.offers.findActiveReservation(primary, listingId),
      this.orders.findOpenOrderOfListing(primary, listingId),
      this.orders.findPayoutAccount(primary, listing.sellerId),
      this.settings.orderSettings(),
    ]);
    const reservedForYou = reservation !== undefined && reservation.buyerId === userId;
    const pricePaise = reservedForYou ? reservation.pricePaise : listing.pricePaise;
    const reason: OrderErrorCode | null =
      listing.sellerId === userId
        ? OrderErrorCode.OwnListing
        : openOrder !== undefined
          ? openOrder.buyerId === userId
            ? OrderErrorCode.AlreadyOpen
            : OrderErrorCode.ListingReserved
          : listing.status === 'reserved' && !reservedForYou
            ? OrderErrorCode.ListingReserved
            : listing.status !== 'active' && listing.status !== 'reserved'
              ? OrderErrorCode.ListingUnavailable
              : null;
    const totals = orderTotals(pricePaise, 'secure_pay', settings.buyerProtectionFeeBps);
    return {
      buyNowAvailable: reason === null,
      reason,
      securePayAvailable: this.payments.configured && offersSecurePay(payout),
      feeBps: totals.feeBps,
      pricePaise,
      buyerFeePaise: totals.buyerFeePaise,
      totalPaise: totals.totalPaise,
      reservedForYou,
      openOrderId: openOrder?.buyerId === userId ? openOrder.id : null,
    };
  }

  /** One order of the caller (404 for anyone else). */
  async get(userId: string, orderId: string): Promise<Order> {
    const row = await this.orders.findOrder(this.orders.primary, orderId);
    const role = row === undefined ? undefined : orderRole(row, userId);
    if (row === undefined || role === undefined) throw orderError(OrderErrorCode.NotFound);
    const [view] = await this.views(userId, [row]);
    if (view === undefined) throw orderError(OrderErrorCode.NotFound);
    return view;
  }

  /** `GET /v1/me/orders`: the caller's orders as buyer or as seller, newest first. */
  async list(userId: string, query: OrdersQuery): Promise<OrderPage> {
    const after = decodeCursor(query.cursor);
    const records = await this.orders.pageForUser(userId, query.role, after, query.limit + 1);
    const page = records.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: await this.views(
        userId,
        page.map((record) => record.row),
      ),
      nextCursor:
        records.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.createdAtExact, id: last.row.id })
          : null,
    };
  }

  private async views(userId: string, rows: readonly OrderRow[]): Promise<Order[]> {
    if (rows.length === 0) return [];
    const [listings, members, tickets, reviews] = await Promise.all([
      this.orders.listingSummaries(
        rows.map((row) => row.listingId),
        this.env.MEDIA_PUBLIC_BASE_URL,
      ),
      this.orders.members(rows.map((row) => (row.buyerId === userId ? row.sellerId : row.buyerId))),
      this.orders.latestTickets(rows.map((row) => row.id)),
      this.reviews.orderReviewStates(userId, rows),
    ]);
    const now = new Date();
    return rows.flatMap((row) => {
      const role = orderRole(row, userId);
      if (role === undefined) return [];
      return [
        toOrderView(row, role, {
          listing: listings.get(row.listingId),
          other: members.get(role === 'buyer' ? row.sellerId : row.buyerId),
          ticket: tickets.get(row.id),
          review: reviews.get(row.id),
          now,
        }),
      ];
    });
  }

  // ---- Creating an order -----------------------------------------------------------------------

  /**
   * `POST /v1/orders`: the buyer starts an order, in ONE transaction:
   * - listing reserved for the caller (accepted offer, or their own earlier Buy now) → order at the
   *   reservation's price;
   * - listing active → Buy now at the asking price: a reservation (`buy_now`, reservation_hours)
   *   and the listing reserved; the caller's own open negotiation is withdrawn, other buyers'
   *   open negotiations become backup offers;
   * - reserved for someone else → 409 `order.listing_reserved`; own listing → 409; one open order
   *   per listing.
   * Meet in person: `awaiting_meetup`, the reservation lasts until the meetup deadline. Secure Pay
   * (seller's payout account activated + switched on, Razorpay configured): `awaiting_payment`
   * until the reservation ends, with a Razorpay order (amount = price + fee, a held Route transfer
   * of the price to the seller) created after the rows are written and before the commit (a
   * Razorpay failure rolls everything back: 502).
   */
  async create(userId: string, input: CreateOrderRequest, key: string): Promise<Order> {
    const { value } = await this.lifecycle.run<StoredOrderResponse>({
      userId,
      requireActiveUser: true,
      limit: { bucket: 'user:order-create', rule: ORDER_CREATE_LIMIT },
      idempotency: {
        scope: OrderIdempotencyScope.Create,
        key,
        path: '/v1/orders',
        body: input,
        status: 201,
        isStored: isStoredOrder,
      },
      work: (tx, effects) => this.createInTransaction(tx, effects, userId, input),
    });
    return this.get(userId, value.orderId);
  }

  private async createInTransaction(
    tx: Tx,
    effects: OrderEffects,
    userId: string,
    input: CreateOrderRequest,
  ): Promise<StoredOrderResponse> {
    const listing = await this.offers.lockListing(tx, input.listingId);
    if (
      listing === undefined ||
      !isPublicListing({ status: listing.status, sellerStatus: listing.sellerStatus })
    ) {
      throw new NotFoundException(ListingErrorCode.NotFound);
    }
    if (listing.sellerId === userId) throw orderError(OrderErrorCode.OwnListing);
    // Step 19: no orders between users when either blocked the other.
    await this.blocks.assertCanContact(tx, userId, listing.sellerId);
    let payout: SellerPayoutAccount | undefined;
    if (input.method === 'secure_pay') {
      this.payments.requireGateway();
      payout = await this.orders.findPayoutAccount(tx, listing.sellerId);
      if (!offersSecurePay(payout)) throw orderError(OrderErrorCode.SecurePayUnavailable);
    }

    // Lock order: listing → negotiation → reservation → order.
    const peek = await this.offers.findActiveReservation(tx, listing.id);
    const ownOpen =
      peek === undefined
        ? await this.offers.findOpenNegotiation(tx, listing.id, userId)
        : undefined;
    const negotiationId = peek?.negotiationId ?? ownOpen?.id ?? null;
    const negotiation =
      negotiationId === null ? undefined : await this.offers.lockNegotiation(tx, negotiationId);
    let reservation = await this.offers.lockActiveReservation(tx, listing.id);
    const marketSettings = await this.settings.inTransaction(tx);
    const settings = await this.settings.orderSettingsInTransaction(tx);
    const now = await this.offers.clock(tx);
    if ((await this.orders.findOpenOrderOfListing(tx, listing.id)) !== undefined) {
      throw orderError(OrderErrorCode.AlreadyOpen);
    }

    let pricePaise: number;
    if (listing.status === 'reserved') {
      if (reservation === undefined) throw orderError(OrderErrorCode.ListingUnavailable);
      if (reservation.buyerId !== userId) throw orderError(OrderErrorCode.ListingReserved);
      if (isExpired(reservation.expiresAt, now))
        throw orderError(OrderErrorCode.ListingUnavailable);
      pricePaise = reservation.pricePaise;
    } else if (listing.status === 'active') {
      if (reservation !== undefined) throw orderError(OrderErrorCode.ListingReserved);
      if (listing.pricePaise === null) throw orderError(OrderErrorCode.ListingUnavailable);
      pricePaise = listing.pricePaise;
      if (negotiation !== undefined && negotiation.buyerId === userId) {
        await this.withdrawForBuyNow(
          tx,
          effects,
          negotiation,
          listing.status,
          marketSettings.maxBuyerProposals,
          now,
        );
      }
      reservation = await this.offers.insertReservation(tx, {
        listingId: listing.id,
        buyerId: userId,
        negotiationId: null,
        source: 'buy_now',
        pricePaise,
        status: 'active',
        expiresAt: reservationExpiresAt(now, marketSettings),
      });
      await this.offers.setListingStatus(tx, listing.id, 'reserved');
      await enqueueListingEvent(
        tx,
        ListingOutboxEvent.Updated,
        { id: listing.id, sellerId: listing.sellerId, status: 'reserved' },
        listing.status,
        { fields: ['status'] },
      );
      effects.reservationChangedListingIds.add(listing.id);
      effects.listingIds.add(listing.id);
    } else {
      throw orderError(OrderErrorCode.ListingUnavailable);
    }

    const conversation = await this.offers.lockOrCreateConversation(tx, {
      listingId: listing.id,
      buyerId: userId,
      sellerId: listing.sellerId,
    });
    await this.offers.markDealAccepted(tx, conversation.id, now);

    const totals = orderTotals(pricePaise, input.method, settings.buyerProtectionFeeBps);
    const meetup = input.method === 'meet_in_person';
    const meetupDeadline = meetup ? meetupDeadlineAt(now, settings) : null;
    let order = await this.orders.insertOrder(tx, {
      listingId: listing.id,
      buyerId: userId,
      sellerId: listing.sellerId,
      conversationId: conversation.id,
      negotiationId: reservation.negotiationId,
      reservationId: reservation.id,
      source: reservation.negotiationId === null ? 'buy_now' : 'offer',
      method: input.method,
      status: meetup ? 'awaiting_meetup' : 'awaiting_payment',
      pricePaise: totals.pricePaise,
      buyerFeePaise: totals.buyerFeePaise,
      totalPaise: totals.totalPaise,
      feeBps: totals.feeBps,
      paymentDeadlineAt: meetup ? null : reservation.expiresAt,
      meetupDeadlineAt: meetupDeadline,
    });

    if (meetupDeadline !== null) {
      // The listing stays reserved for the buyer until the meetup deadline (the worker's
      // reservation expiry must not end it earlier).
      await this.offers.extendReservation(tx, reservation.id, meetupDeadline);
    } else {
      const account = payout?.razorpayAccountId ?? null;
      if (account === null) throw orderError(OrderErrorCode.SecurePayUnavailable);
      const created = await this.payments.call((gateway) =>
        gateway.createOrder({
          amountPaise: order.totalPaise,
          receipt: order.id,
          notes: { orderId: order.id },
          transfers: [
            {
              account,
              amountPaise: order.pricePaise,
              onHold: true,
              notes: { orderId: order.id },
            },
          ],
        }),
      );
      if (created.amount !== order.totalPaise || created.currency !== 'INR') {
        throw providerError(new Error('Razorpay order amount differs'));
      }
      order = await this.orders.updateOrder(tx, order.id, { razorpayOrderId: created.id });
      await this.lifecycle.logPayment(tx, {
        orderId: order.id,
        userId,
        kind: 'order_created',
        razorpayOrderId: created.id,
        amountPaise: created.amount,
        status: created.status,
      });
    }

    this.lifecycle.notice(
      effects,
      order,
      meetup ? 'order.created_meetup' : 'order.created_secure_pay',
    );
    await this.lifecycle.event(tx, OrderOutboxEvent.Created, order, 'buyer');
    return { orderId: order.id };
  }

  /**
   * Buy now ends the buyer's own open negotiation on the listing (withdrawn). If the state
   * machine refuses (e.g. its offer already expired, waiting for the worker), it is left as is.
   */
  private async withdrawForBuyNow(
    tx: Tx,
    effects: OrderEffects,
    negotiation: Negotiation,
    listingStatus: 'active',
    maxProposals: number,
    now: Date,
  ): Promise<void> {
    const result = negotiationTransition(
      { status: negotiation.status, proposals: negotiation.proposals },
      'withdraw',
      'buyer',
      { maxProposals, expired: isExpired(negotiation.expiresAt, now), listingStatus },
    );
    if (!result.ok) return;
    const currentId = negotiation.currentOfferId;
    if (currentId !== null) {
      const current = (await this.offers.offersByIds(tx, [currentId])).get(currentId);
      if (current?.status === 'pending') {
        await this.offers.updateOffer(tx, current.id, {
          status: result.transition.currentOfferStatus,
          respondedAt: now,
        });
      }
    }
    const closed = await this.offers.updateNegotiation(tx, negotiation.id, {
      status: result.transition.status,
      declineReason: result.transition.declineReason,
      expiresAt: null,
      closedAt: now,
    });
    effects.notices.push({
      conversationId: closed.conversationId,
      memberIds: [closed.buyerId, closed.sellerId],
      data: { code: 'offer.withdrawn', params: {} },
    });
    await enqueueOfferEvent(tx, OfferOutboxEvent.NegotiationClosed, {
      negotiationId: closed.id,
      listingId: closed.listingId,
      buyerId: closed.buyerId,
      sellerId: closed.sellerId,
      status: closed.status,
      ...(currentId === null ? {} : { offerId: currentId }),
      by: 'buyer',
    });
    effects.negotiationIds.add(closed.id);
  }

  // ---- Checkout ----------------------------------------------------------------------------------

  /**
   * `POST /v1/orders/{id}/checkout-session` (buyer, awaiting payment, before the deadline): a
   * short-lived link to the website checkout page. A replay of the same key gets a NEW token (the
   * token is never stored outside Redis, and only hashed there).
   */
  async checkoutSession(userId: string, orderId: string, key: string): Promise<CheckoutSession> {
    this.payments.requireGateway();
    await this.lifecycle.run<StoredOrderResponse>({
      userId,
      requireActiveUser: true,
      limit: { bucket: 'user:order-action', rule: ORDER_ACTION_LIMIT },
      idempotency: {
        scope: OrderIdempotencyScope.CheckoutSession,
        key,
        path: `/v1/orders/${orderId}/checkout-session`,
        body: {},
        status: 200,
        isStored: isStoredOrder,
      },
      work: async (tx) => {
        const order = await this.orders.findOrder(tx, orderId);
        if (order === undefined || orderRole(order, userId) === undefined) {
          throw orderError(OrderErrorCode.NotFound);
        }
        return { orderId: order.id };
      },
    });
    // Checked on every call (also replays): the order may have changed since.
    const order = await this.orders.findOrder(this.orders.primary, orderId);
    const role = order === undefined ? undefined : orderRole(order, userId);
    if (order === undefined || role === undefined) throw orderError(OrderErrorCode.NotFound);
    const settings = await this.settings.orderSettings();
    const check = orderTransition(order, 'pay', role, new Date(), settings);
    if (!check.ok) throw orderError(check.code);
    if (order.razorpayOrderId === null) throw orderError(OrderErrorCode.InvalidState);
    const { token, expiresAt } = await this.tokens.issue({
      orderId: order.id,
      buyerId: order.buyerId,
    });
    return { token, expiresAt: expiresAt.toISOString(), url: checkoutPath(order.id, token) };
  }

  // ---- Member actions ------------------------------------------------------------------------------

  /** Seller (Secure Pay, paid): handed over; the money is released escrow_auto_release_hours later. */
  handedOver(userId: string, orderId: string, key: string): Promise<Order> {
    return this.act(
      userId,
      orderId,
      'mark_handed_over',
      {},
      key,
      async (tx, effects, locked, role) => {
        const updated = await this.transition(tx, effects, locked, 'mark_handed_over', role);
        await this.lifecycle.event(tx, OrderOutboxEvent.HandedOver, updated, role);
        this.lifecycle.notice(effects, updated, 'order.handed_over');
      },
    );
  }

  /**
   * Buyer (Secure Pay, paid): received. The escrow is released at once; if Razorpay fails, the
   * order stays paid with `release_at = now` and the worker's order timer retries within a minute.
   */
  confirmReceived(userId: string, orderId: string, key: string): Promise<Order> {
    return this.act(
      userId,
      orderId,
      'confirm_received',
      {},
      key,
      async (tx, effects, locked, role) => {
        const confirmed = await this.transition(tx, effects, locked, 'confirm_received', role);
        const current: LockedOrder = { ...locked, order: confirmed };
        const release = orderTransition(
          confirmed,
          'complete_release',
          'system',
          locked.now,
          locked.settings,
        );
        if (!release.ok) return;
        let transferId: string;
        try {
          transferId = (await this.payments.releaseTransfer(confirmed)).id;
        } catch {
          await this.lifecycle.logPayment(tx, {
            orderId: confirmed.id,
            userId: confirmed.sellerId,
            kind: 'transfer_failed',
            razorpayPaymentId: confirmed.razorpayPaymentId,
            razorpayTransferId: confirmed.razorpayTransferId,
            errorCode: OrderErrorCode.PayoutProviderError,
            details: { retry: 'worker' },
          });
          return;
        }
        const completed = await this.lifecycle.apply(
          tx,
          effects,
          current,
          release.transition,
          'buyer',
          {
            razorpayTransferId: transferId,
          },
        );
        await this.lifecycle.logPayment(tx, {
          orderId: completed.id,
          userId: completed.sellerId,
          kind: 'transfer_released',
          razorpayPaymentId: completed.razorpayPaymentId,
          razorpayTransferId: transferId,
          amountPaise: completed.pricePaise,
        });
        await this.lifecycle.event(tx, OrderOutboxEvent.Completed, completed, 'buyer');
        this.lifecycle.notice(effects, completed, 'order.completed');
      },
    );
  }

  /** Buyer (Secure Pay, paid, before the release): dispute → support ticket, escrow on hold. */
  dispute(userId: string, orderId: string, input: DisputeRequest, key: string): Promise<Order> {
    return this.act(userId, orderId, 'dispute', input, key, async (tx, effects, locked, role) => {
      const disputed = await this.transition(tx, effects, locked, 'dispute', role);
      await this.orders.insertTicket(tx, {
        orderId: disputed.id,
        openedBy: userId,
        kind: 'order_dispute',
        reason: input.reason,
        description: input.description,
        status: 'open',
      });
      await this.lifecycle.event(tx, OrderOutboxEvent.Disputed, disputed, role);
      this.lifecycle.notice(effects, disputed, 'order.disputed');
    });
  }

  /**
   * Meet in person, either side: the first mark starts the confirm window (auto-complete after
   * meetup_confirm_hours); the second completes the order and sells the listing.
   */
  markCompleted(userId: string, orderId: string, key: string): Promise<Order> {
    return this.act(
      userId,
      orderId,
      'mark_completed',
      {},
      key,
      async (tx, effects, locked, role) => {
        const updated = await this.transition(tx, effects, locked, 'mark_completed', role);
        const done = updated.status === 'completed';
        await this.lifecycle.event(
          tx,
          done ? OrderOutboxEvent.Completed : OrderOutboxEvent.MarkedCompleted,
          updated,
          role,
        );
        this.lifecycle.notice(
          effects,
          updated,
          done ? 'order.completed' : 'order.marked_completed',
        );
      },
    );
  }

  /**
   * Meet in person, the side that has not marked it completed: a problem. Stops the auto-complete
   * and opens a support ticket (`meetup_problem`).
   */
  reportProblem(
    userId: string,
    orderId: string,
    input: ReportProblemRequest,
    key: string,
  ): Promise<Order> {
    return this.act(
      userId,
      orderId,
      'report_problem',
      input,
      key,
      async (tx, effects, locked, role) => {
        const updated = await this.transition(tx, effects, locked, 'report_problem', role);
        await this.orders.insertTicket(tx, {
          orderId: updated.id,
          openedBy: userId,
          kind: 'meetup_problem',
          reason: input.reason,
          description: input.description,
          status: 'open',
        });
      },
    );
  }

  /**
   * Cancel: meet in person (either side, before completion) or Secure Pay before payment (either
   * side). The reservation ends and the listing is active again; backup buyers are told.
   */
  cancel(userId: string, orderId: string, key: string): Promise<Order> {
    return this.act(userId, orderId, 'cancel', {}, key, async (tx, effects, locked, role) => {
      const cancelled = await this.transition(tx, effects, locked, 'cancel', role);
      await this.lifecycle.event(tx, OrderOutboxEvent.Cancelled, cancelled, role);
      this.lifecycle.notice(effects, cancelled, 'order.cancelled');
    });
  }

  /** A member action: rate limit, key, locks, then `work`; answers with the caller's view. */
  private async act(
    userId: string,
    orderId: string,
    action: MemberAction,
    body: unknown,
    key: string,
    work: (tx: Tx, effects: OrderEffects, locked: LockedOrder, role: OrderRole) => Promise<void>,
  ): Promise<Order> {
    await this.lifecycle.run<StoredOrderResponse>({
      userId,
      requireActiveUser: true,
      limit: { bucket: 'user:order-action', rule: ORDER_ACTION_LIMIT },
      idempotency: {
        scope: ACTION_SCOPES[action],
        key,
        path: `/v1/orders/${orderId}/${ACTION_PATHS[action]}`,
        body,
        status: 200,
        isStored: isStoredOrder,
      },
      work: async (tx, effects) => {
        const locked = await this.lifecycle.lock(tx, orderId, userId);
        const role = orderRole(locked.order, userId);
        if (role === undefined) throw orderError(OrderErrorCode.NotFound);
        await work(tx, effects, locked, role);
        return { orderId };
      },
    });
    return this.get(userId, orderId);
  }

  /** Checks the action with the state machine under the locks and writes it. */
  private async transition(
    tx: Tx,
    effects: OrderEffects,
    locked: LockedOrder,
    action: MemberAction,
    role: OrderRole,
  ): Promise<OrderRow> {
    const result = orderTransition(locked.order, action, role, locked.now, locked.settings);
    if (!result.ok) throw orderError(result.code);
    return this.lifecycle.apply(tx, effects, locked, result.transition, role);
  }
}

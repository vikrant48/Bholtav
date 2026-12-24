import {
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueOfferEvent,
  enqueueOrderEvent,
  ListingOutboxEvent,
  type Negotiation,
  type NewPaymentEvent,
  type OrderEventActor,
  type OrderOutboxEventType,
  type OrderRow,
  type Reservation,
  type StoredSystemMessageData,
  type Tx,
} from '@bholtav/db';
import { sanitizeRazorpayPayload } from '@bholtav/payments';
import {
  AuthErrorCode,
  type ChatSystemCode,
  OrderErrorCode,
  type OrderSettings,
  type OrderTransition,
} from '@bholtav/validation';
import { ChatBroadcaster } from '../chat/chat-broadcaster.js';
import type { MessageRecord } from '../chat/chat.repository.js';
import { ChatService } from '../chat/chat.service.js';
import { lockActiveUser } from '../common/active-user.js';
import { hashRequest, IDEMPOTENCY_KEY_REUSED } from '../idempotency/idempotency.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import { ListingsCache } from '../listings/listings.cache.js';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import { OfferViewsService } from '../offers/offer-views.service.js';
import { type OfferListing, OffersRepository } from '../offers/offers.repository.js';
import { endListingReservation } from '../offers/reservation-ending.js';
import { RateLimiter, type RateLimitRule } from '../rate-limit/rate-limiter.service.js';
import { ORDER_KEY_TTL_SECONDS, type OrderIdempotencyScope } from './orders.constants.js';
import { orderError, orderErrorFromDatabase } from './orders.errors.js';
import { type OrderChange, OrdersRepository } from './orders.repository.js';
import { orderRole } from './orders.view.js';

/** The chat notices about orders (`chat.system.order.*`, params `{ orderId }`). */
export type OrderNoticeCode = Extract<ChatSystemCode, `order.${string}`>;

/** What a committed order change has to tell the apps (sent after the commit). */
export class OrderEffects {
  /** Chat notices to insert at the end of the transaction (in conversation ID order). */
  readonly notices: {
    conversationId: string;
    memberIds: readonly [string, string];
    data: StoredSystemMessageData;
  }[] = [];
  /** Inserted chat messages, each for both members of its conversation. */
  readonly messages: { message: MessageRecord; memberIds: readonly [string, string] }[] = [];
  /** Listings whose reservation changed: every open negotiation's view changed (backup offers). */
  readonly reservationChangedListingIds = new Set<string>();
  /** Negotiations whose view changed. */
  readonly negotiationIds = new Set<string>();
  /** Listings whose cached public page is stale. */
  readonly listingIds = new Set<string>();
}

/** An order's rows, locked in the fixed order (listing → reservation → order). */
export interface LockedOrder {
  readonly listing: OfferListing;
  readonly reservation: Reservation | undefined;
  readonly order: OrderRow;
  readonly settings: OrderSettings;
  /** Database clock, read after the locks. */
  readonly now: Date;
}

/** How the reservation of an order that did not go ahead ends. */
export type ReservationRelease =
  | { readonly status: 'cancelled'; readonly cancelledBy: 'buyer' | 'seller' | 'moderation' }
  | { readonly status: 'expired' };

export interface OrderChangeInput<T> {
  /**
   * The user the change is made for (the idempotency key and rate limit belong to them). Left out
   * for webhooks.
   */
  readonly userId?: string;
  /** Refuse unless the user's account is active (members' own actions). */
  readonly requireActiveUser: boolean;
  /** Idempotency (brief §4): scope + key; left out for webhooks and admin actions. */
  readonly idempotency?: {
    readonly scope: OrderIdempotencyScope;
    readonly key: string;
    readonly path: string;
    readonly body: unknown;
    readonly status: number;
    readonly isStored: (value: unknown) => value is T;
  };
  readonly limit?: { readonly bucket: string; readonly rule: RateLimitRule };
  readonly work: (tx: Tx, effects: OrderEffects) => Promise<T>;
}

/**
 * The shared machinery of order changes (Step 17), used by the member actions, the checkout and
 * webhook payment path and support resolutions:
 *
 * - `run`: ONE transaction with rate limit, account check and idempotency key; chat notices are
 *   inserted at its end in conversation order; broadcasts after the commit (best effort).
 * - `lock`: listing → reservation → order (the bargaining lock order, extended), then the
 *   settings and the database clock.
 * - `apply`: writes a transition of the pure state machine (`orderTransition`) and carries out its
 *   listing effects: `mark_listing_sold` (the Step 15 sold path: listing sold, reservation
 *   completed, `listing.sold` → the worker declines the other negotiations and tells their
 *   buyers) and `release_listing` (reservation ended, listing active again, backup buyers told).
 *   Razorpay effects (refund, release) are the callers'.
 */
@Injectable()
export class OrderLifecycle {
  private readonly logger = new Logger(OrderLifecycle.name);

  constructor(
    readonly orders: OrdersRepository,
    readonly offers: OffersRepository,
    private readonly settings: MarketplaceSettingsService,
    private readonly idempotency: IdempotencyRepository,
    private readonly limiter: RateLimiter,
    private readonly chat: ChatService,
    private readonly broadcaster: ChatBroadcaster,
    private readonly views: OfferViewsService,
    private readonly listingsCache: ListingsCache,
  ) {}

  /** Runs a change; returns its value and whether it was a replay of an earlier request. */
  async run<T>(input: OrderChangeInput<T>): Promise<{ value: T; replay: boolean }> {
    const userId = input.userId;
    if (
      userId === undefined &&
      (input.limit !== undefined || input.idempotency !== undefined || input.requireActiveUser)
    ) {
      throw new Error('an order change with a rate limit, key or account check needs a user');
    }
    if (input.limit !== undefined && userId !== undefined) {
      await this.limiter.consume(input.limit.bucket, userId, input.limit.rule);
    }
    const keyed = input.idempotency;
    const keyInput =
      keyed === undefined || userId === undefined
        ? undefined
        : {
            userId,
            scope: keyed.scope,
            key: keyed.key,
            requestHash: hashRequest('POST', keyed.path, keyed.body),
            ttlSeconds: ORDER_KEY_TTL_SECONDS,
          };
    const effects = new OrderEffects();
    let outcome: { value: T; replay: boolean };
    try {
      outcome = await this.orders.primary.transaction(async (tx) => {
        if (
          input.requireActiveUser &&
          userId !== undefined &&
          !(await lockActiveUser(tx, userId, 'key share'))
        ) {
          throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
        }
        if (keyed !== undefined && keyInput !== undefined) {
          const claim = await this.idempotency.claim(tx, keyInput);
          if (claim.kind === 'mismatch') {
            throw new UnprocessableEntityException(IDEMPOTENCY_KEY_REUSED);
          }
          if (claim.kind === 'replay') {
            if (!keyed.isStored(claim.body))
              throw new Error(`stored ${keyed.scope} response is invalid`);
            return { value: claim.body, replay: true };
          }
        }
        const value = await input.work(tx, effects);
        await this.flushNotices(tx, effects);
        if (keyed !== undefined && keyInput !== undefined) {
          await this.idempotency.complete(tx, keyInput, keyed.status, value);
        }
        return { value, replay: false };
      });
    } catch (error) {
      throw orderErrorFromDatabase(error) ?? error;
    }
    if (!outcome.replay) await this.afterCommit(effects);
    return outcome;
  }

  /**
   * Locks an order's rows. With `memberId`, non-members get 404 (`order.not_found`), as for a
   * missing order.
   */
  async lock(tx: Tx, orderId: string, memberId?: string): Promise<LockedOrder> {
    // The listing is locked first, so the order is found without a lock (listing never changes).
    const found = await this.orders.findOrder(tx, orderId);
    if (
      found === undefined ||
      (memberId !== undefined && orderRole(found, memberId) === undefined)
    ) {
      throw orderError(OrderErrorCode.NotFound);
    }
    const listing = await this.offers.lockListing(tx, found.listingId);
    const reservation = await this.offers.lockReservation(tx, found.reservationId);
    const order = await this.orders.lockOrder(tx, orderId);
    if (listing === undefined || order === undefined) throw orderError(OrderErrorCode.NotFound);
    const settings = await this.settings.orderSettingsInTransaction(tx);
    const now = await this.offers.clock(tx);
    return { listing, reservation, order, settings, now };
  }

  /** Writes a transition and its listing effects; returns the updated order. */
  async apply(
    tx: Tx,
    effects: OrderEffects,
    locked: LockedOrder,
    transition: OrderTransition,
    by: OrderEventActor,
    extra: OrderChange = {},
  ): Promise<OrderRow> {
    const updated = await this.orders.updateOrder(tx, locked.order.id, {
      status: transition.status,
      ...transition.set,
      ...(transition.cancelReason === null ? {} : { cancelReason: transition.cancelReason }),
      ...extra,
    });
    for (const effect of transition.effects) {
      if (effect === 'mark_listing_sold') {
        await this.markListingSold(tx, effects, locked.listing, locked.now);
      } else if (effect === 'release_listing') {
        await this.releaseListing(
          tx,
          effects,
          locked,
          by === 'buyer' || by === 'seller'
            ? { status: 'cancelled', cancelledBy: by }
            : // Support cancelled the order (Step 20, meetup problem): like a moderator's action.
              by === 'admin'
              ? { status: 'cancelled', cancelledBy: 'moderation' }
              : { status: 'expired' },
        );
      }
    }
    return updated;
  }

  /**
   * The sale is done (Secure Pay captured / meet in person completed): the reservation is
   * completed and the listing sold; `listing.sold` makes the worker decline every other open
   * negotiation and tell those buyers (the Step 15 sold path). Idempotent.
   */
  async markListingSold(
    tx: Tx,
    effects: OrderEffects,
    listing: OfferListing,
    now: Date,
  ): Promise<void> {
    await endListingReservation(tx, listing.id, { status: 'completed' });
    if (listing.status === 'reserved' || listing.status === 'active') {
      await this.orders.markListingSold(tx, listing.id, now);
      await enqueueListingEvent(
        tx,
        ListingOutboxEvent.Sold,
        { id: listing.id, sellerId: listing.sellerId, status: 'sold' },
        listing.status,
      );
    }
    effects.listingIds.add(listing.id);
    effects.reservationChangedListingIds.add(listing.id);
  }

  /**
   * The order did not go ahead: its reservation ends, the listing is active again and every buyer
   * with an open (backup) negotiation is told in their chat, like the end of a reservation.
   */
  async releaseListing(
    tx: Tx,
    effects: OrderEffects,
    locked: LockedOrder,
    end: ReservationRelease,
  ): Promise<void> {
    const { listing, reservation, now } = locked;
    let ended: Reservation | undefined;
    if (reservation?.status === 'active') {
      ended = await this.offers.updateReservation(tx, reservation.id, {
        status: end.status,
        cancelledBy: end.status === 'cancelled' ? end.cancelledBy : null,
        endedAt: now,
      });
    }
    if (listing.status === 'reserved') {
      await this.offers.setListingStatus(tx, listing.id, 'active');
      await enqueueListingEvent(
        tx,
        ListingOutboxEvent.Updated,
        { id: listing.id, sellerId: listing.sellerId, status: 'active' },
        listing.status,
        { fields: ['status'] },
      );
    }
    for (const backup of await this.offers.openNegotiationsOfListing(tx, listing.id)) {
      effects.notices.push({
        conversationId: backup.conversationId,
        memberIds: [backup.buyerId, backup.sellerId],
        data: { code: 'offer.listing_available', params: {} },
      });
    }
    if (ended !== undefined && ended.negotiationId !== null) {
      const negotiation: Negotiation | undefined = await this.offers.findNegotiation(
        tx,
        ended.negotiationId,
      );
      if (negotiation !== undefined) {
        await enqueueOfferEvent(tx, 'offer.reservation_ended', {
          negotiationId: negotiation.id,
          listingId: listing.id,
          buyerId: negotiation.buyerId,
          sellerId: negotiation.sellerId,
          status: negotiation.status,
          by:
            end.status === 'cancelled' && end.cancelledBy !== 'moderation'
              ? end.cancelledBy
              : 'system',
          reservationId: ended.id,
          reservationStatus: ended.status,
        });
        effects.negotiationIds.add(negotiation.id);
      }
    }
    effects.reservationChangedListingIds.add(listing.id);
    effects.listingIds.add(listing.id);
  }

  /** Queues an order notice in the order's chat (inserted at the end of the transaction). */
  notice(effects: OrderEffects, order: OrderRow, code: OrderNoticeCode): void {
    effects.notices.push({
      conversationId: order.conversationId,
      memberIds: [order.buyerId, order.sellerId],
      data: { code, params: { orderId: order.id } },
    });
  }

  /** Records an `order.*` outbox event (notifications for the members, Step 16 pipeline). */
  async event(
    tx: Tx,
    type: Exclude<OrderOutboxEventType, 'payout_account.updated'>,
    order: OrderRow,
    by: OrderEventActor,
  ): Promise<void> {
    await enqueueOrderEvent(tx, type, {
      orderId: order.id,
      listingId: order.listingId,
      buyerId: order.buyerId,
      sellerId: order.sellerId,
      status: order.status,
      by,
    });
  }

  /** Appends to the payment log, with `details` sanitised (no card, UPI, contact, bank, PAN). */
  async logPayment(
    executor: Tx | OrdersRepository['primary'],
    values: Omit<NewPaymentEvent, 'details' | 'id' | 'createdAt' | 'provider'> & {
      readonly details?: unknown;
    },
  ): Promise<void> {
    const { details, ...rest } = values;
    await this.orders.logPaymentEvent(executor, {
      ...rest,
      details: sanitizeRazorpayPayload(details ?? {}),
    });
  }

  /** Inserts the queued notices, locking conversations in ID order (no deadlocks). */
  private async flushNotices(tx: Tx, effects: OrderEffects): Promise<void> {
    const notices = effects.notices
      .splice(0)
      .sort((a, b) =>
        a.conversationId < b.conversationId ? -1 : a.conversationId > b.conversationId ? 1 : 0,
      );
    for (const notice of notices) {
      const conversation = await this.offers.lockConversation(tx, notice.conversationId);
      if (conversation === undefined) throw new Error('notice without conversation');
      const message = await this.offers.insertSystemMessage(tx, conversation.id, notice.data);
      effects.messages.push({ message, memberIds: notice.memberIds });
    }
  }

  /**
   * Tells the apps about a committed change (best effort, like the offers service): stale listing
   * pages leave the cache, members get the new chat notices and the changed negotiations (backup
   * offers) as they see them.
   */
  private async afterCommit(effects: OrderEffects): Promise<void> {
    try {
      await Promise.all([...effects.listingIds].map((id) => this.listingsCache.invalidate(id)));

      const messagesByMember = new Map<string, MessageRecord[]>();
      for (const { message, memberIds } of effects.messages) {
        for (const memberId of memberIds) {
          messagesByMember.set(memberId, [...(messagesByMember.get(memberId) ?? []), message]);
        }
      }
      for (const [memberId, rows] of messagesByMember) {
        for (const message of await this.chat.views(memberId, rows)) {
          this.broadcaster.messageTo(memberId, { conversationId: message.conversationId, message });
        }
      }

      const ids = new Set(effects.negotiationIds);
      for (const listingId of effects.reservationChangedListingIds) {
        for (const row of await this.offers.openNegotiationsOfListing(
          this.offers.primary,
          listingId,
        )) {
          ids.add(row.id);
        }
      }
      const rows = await this.offers.negotiationsByIds(this.offers.primary, [...ids]);
      const byMember = new Map<string, Negotiation[]>();
      for (const row of rows) {
        for (const memberId of [row.buyerId, row.sellerId]) {
          byMember.set(memberId, [...(byMember.get(memberId) ?? []), row]);
        }
      }
      for (const [memberId, memberRows] of byMember) {
        const views = await this.views.negotiations(memberId, memberRows);
        for (const row of memberRows) {
          const negotiation = views.get(row.id);
          if (negotiation !== undefined) {
            this.broadcaster.offerUpdated(memberId, {
              conversationId: row.conversationId,
              negotiation,
            });
          }
        }
      }
    } catch (error) {
      this.logger.warn(
        `Order broadcast failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

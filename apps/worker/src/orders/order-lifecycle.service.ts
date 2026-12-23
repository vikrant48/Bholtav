import { Injectable } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueOfferEvent,
  enqueueOrderEvent,
  ListingOutboxEvent,
  type Negotiation,
  OfferOutboxEvent,
  type OrderEventActor,
  OrderOutboxEvent,
  type OrderOutboxEventType,
  type OrderRow,
  type Reservation,
  type Tx,
} from '@bholtav/db';
import { type ChatSystemCode, type OrderTransition, orderTransition } from '@bholtav/validation';
import { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';
import {
  type ChatBroadcast,
  type OfferBroadcast,
  OfferNotifier,
} from '../offers/offer-notifier.service.js';
import { type LockedListing, OffersRepository } from '../offers/offers.repository.js';
import { OrdersRepository } from './orders.repository.js';

/** The rows of one order, locked in this order by the caller: listing → reservation → order. */
export interface OrderLocks {
  readonly listing: LockedListing;
  readonly reservation: Reservation;
  readonly order: OrderRow;
}

/** What an order change did, to broadcast after the commit. */
export interface OrderChange {
  readonly order: OrderRow;
  readonly broadcast: OfferBroadcast;
  /** The listing is active again (drop its cached view). */
  readonly relisted: boolean;
  /** The listing was sold now (drop its cached view). */
  readonly sold: boolean;
}

/** What the reservation expiry job must do with a reservation that has an order. */
export type ReservationExpiryDecision =
  | { readonly kind: 'no_order' }
  /** The order's own timers end the reservation (meetup, paid, or payment not yet due). */
  | { readonly kind: 'order_owns' }
  /** The unpaid order was cancelled with the reservation. */
  | { readonly kind: 'cancelled'; readonly change: OrderChange };

/** The `order.*` event and system message of an order's new status (system changes). */
const STATUS_EVENTS = {
  cancelled: { event: OrderOutboxEvent.Cancelled, code: 'order.cancelled' },
  completed: { event: OrderOutboxEvent.Completed, code: 'order.completed' },
  refunded: { event: OrderOutboxEvent.Refunded, code: 'order.refunded' },
} as const satisfies Record<
  string,
  {
    event: Exclude<OrderOutboxEventType, typeof OrderOutboxEvent.PayoutAccountUpdated>;
    code: ChatSystemCode;
  }
>;

/**
 * The order changes the worker makes (Step 17), shared by the order timers, the Step 15
 * reservation expiry and the listing events, so every path ends an order the same way as the API:
 *
 * - cancelled with its reservation: reservation expired, listing active again (search, cache),
 *   backup buyers get the `offer.listing_available` notice in their chats (their notifications come
 *   from the `order.cancelled` event);
 * - sold: the reservation completed, listing → sold with a `listing.sold` event, which the Step 15
 *   listing job uses to decline the other negotiations (and Step 14 to post "sold" in the chats);
 * - one system message in the order's chat (`order.*`, params `{ orderId }`) and one `order.*`
 *   outbox event (`by: system`) per change. The API writes them for members' actions.
 *
 * All methods run inside the caller's transaction with the locks held; nothing is broadcast here.
 */
@Injectable()
export class OrderLifecycleService {
  constructor(
    private readonly orders: OrdersRepository,
    private readonly offers: OffersRepository,
    private readonly notifier: OfferNotifier,
    private readonly settings: MarketplaceSettingsService,
  ) {}

  /** Writes a transition (status, timestamps, cancel reason) plus extra columns. */
  async apply(
    tx: Tx,
    order: OrderRow,
    transition: OrderTransition,
    extra: Partial<Pick<OrderRow, 'refundId' | 'refundStatus' | 'razorpayTransferId'>> = {},
    cancelReason: OrderRow['cancelReason'] = transition.cancelReason,
  ): Promise<OrderRow> {
    return this.orders.updateOrder(tx, order.id, {
      status: transition.status,
      ...transition.set,
      ...(transition.status === 'cancelled' ? { cancelReason } : {}),
      ...extra,
    });
  }

  /** The system message and outbox event of a system change to `completed/refunded/cancelled`. */
  async announce(
    tx: Tx,
    order: OrderRow,
    status: keyof typeof STATUS_EVENTS,
    by: OrderEventActor = 'system',
  ): Promise<ChatBroadcast> {
    const { event, code } = STATUS_EVENTS[status];
    await enqueueOrderEvent(tx, event, {
      orderId: order.id,
      listingId: order.listingId,
      buyerId: order.buyerId,
      sellerId: order.sellerId,
      status: order.status,
      by,
    });
    return this.notifier.systemMessage(tx, order, code, { orderId: order.id });
  }

  /**
   * Cancels an unpaid order (payment or meetup deadline passed) with its reservation: the
   * reservation expires and the listing is active again for everyone.
   */
  async cancelWithReservation(
    tx: Tx,
    locks: OrderLocks,
    transition: OrderTransition,
    now: Date,
  ): Promise<OrderChange> {
    const { listing, reservation } = locks;
    const order = await this.apply(tx, locks.order, transition);
    const messages: ChatBroadcast[] = [await this.announce(tx, order, 'cancelled')];
    let relisted = false;
    let backups: Negotiation[] = [];
    if (reservation.status === 'active') {
      await this.offers.endReservation(tx, reservation.id, 'expired', null, now);
      relisted = await this.offers.releaseListing(tx, listing.id);
    }
    if (relisted) {
      await enqueueListingEvent(
        tx,
        ListingOutboxEvent.Updated,
        { id: listing.id, sellerId: listing.sellerId, status: 'active' },
        'reserved',
        { fields: ['status'] },
      );
      backups = (await this.offers.openNegotiationsOfListing(tx, listing.id)).filter(
        (backup) => backup.buyerId !== order.buyerId,
      );
      for (const backup of backups) {
        messages.push(await this.notifier.systemMessage(tx, backup, 'offer.listing_available'));
      }
    }
    const negotiation = await this.negotiationOf(tx, reservation);
    const changed = negotiation === undefined ? backups : [negotiation, ...backups];
    return {
      order,
      relisted,
      sold: false,
      broadcast: { messages, updates: await this.updates(tx, changed, now) },
    };
  }

  /** Completes a meet-in-person order (auto-complete): the listing is sold. */
  async completeMeetup(
    tx: Tx,
    locks: OrderLocks,
    transition: OrderTransition,
    now: Date,
  ): Promise<OrderChange> {
    const order = await this.apply(tx, locks.order, transition);
    const sold = await this.markSold(tx, locks.listing, locks.reservation, now);
    const messages = [await this.announce(tx, order, 'completed')];
    const negotiation = await this.negotiationOf(tx, locks.reservation);
    return {
      order,
      relisted: false,
      sold,
      broadcast: {
        messages,
        updates: negotiation === undefined ? [] : await this.updates(tx, [negotiation], now),
      },
    };
  }

  /**
   * The Step 15 "sold" path for a deal: reservation completed (with its `offer.reservation_ended`
   * event when it came from an offer), listing → sold with a `listing.sold` event (other
   * negotiations declined, chats told, search updated by its consumers). Returns whether the
   * listing was sold now (false when it already was).
   */
  async markSold(
    tx: Tx,
    listing: LockedListing,
    reservation: Reservation,
    now: Date,
  ): Promise<boolean> {
    if (reservation.status === 'active') {
      const ended = await this.offers.endReservation(tx, reservation.id, 'completed', null, now);
      const negotiation = await this.negotiationOf(tx, reservation);
      if (negotiation !== undefined) {
        await enqueueOfferEvent(tx, OfferOutboxEvent.ReservationEnded, {
          negotiationId: negotiation.id,
          listingId: negotiation.listingId,
          buyerId: negotiation.buyerId,
          sellerId: negotiation.sellerId,
          status: negotiation.status,
          by: 'system',
          reservationId: ended.id,
          reservationStatus: ended.status,
        });
      }
    }
    const sold = await this.orders.markListingSold(tx, listing.id, now);
    if (sold) {
      await enqueueListingEvent(
        tx,
        ListingOutboxEvent.Sold,
        { id: listing.id, sellerId: listing.sellerId, status: 'sold' },
        listing.status,
      );
    }
    return sold;
  }

  /**
   * Called by the reservation expiry job with the listing and the reservation locked. A
   * meet-in-person order keeps its reservation until the order ends (its own timers); an unpaid
   * Secure Pay order past its payment deadline is cancelled with the reservation.
   */
  async reservationExpiring(
    tx: Tx,
    listing: LockedListing,
    reservation: Reservation,
    now: Date,
  ): Promise<ReservationExpiryDecision> {
    const order = await this.orders.lockOpenOrderOfReservation(tx, reservation.id);
    if (order === undefined) return { kind: 'no_order' };
    if (order.status !== 'awaiting_payment') return { kind: 'order_owns' };
    const result = orderTransition(
      order,
      'expire_payment',
      'system',
      now,
      await this.settings.orders(),
    );
    if (!result.ok) return { kind: 'order_owns' };
    return {
      kind: 'cancelled',
      change: await this.cancelWithReservation(
        tx,
        { listing, reservation, order },
        result.transition,
        now,
      ),
    };
  }

  /**
   * Called by the listing events job when a reserved listing is removed or expires (the caller
   * ends the reservation): the reservation's unpaid order is cancelled (`listing_unavailable`).
   * Returns the chat notice to broadcast, or null when there was no such order.
   */
  async cancelOpenOrderOfReservation(
    tx: Tx,
    reservationId: string,
    now: Date,
  ): Promise<ChatBroadcast | null> {
    const order = await this.orders.lockOpenOrderOfReservation(tx, reservationId);
    if (order === undefined) return null;
    const result = orderTransition(
      order,
      'cancel_reservation',
      'system',
      now,
      await this.settings.orders(),
    );
    // Paid or disputed orders keep going (the listing was sold when paid).
    if (!result.ok) return null;
    const cancelled = await this.apply(tx, order, result.transition, {}, 'listing_unavailable');
    return this.announce(tx, cancelled, 'cancelled');
  }

  private async negotiationOf(tx: Tx, reservation: Reservation): Promise<Negotiation | undefined> {
    return reservation.negotiationId === null
      ? undefined
      : this.offers.negotiation(tx, reservation.negotiationId);
  }

  private async updates(
    tx: Tx,
    rows: readonly Negotiation[],
    now: Date,
  ): Promise<OfferBroadcast['updates']> {
    if (rows.length === 0) return [];
    return this.notifier.updates(tx, rows, await this.settings.get(), now);
  }
}

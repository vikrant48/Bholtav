import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  enqueueOfferEvent,
  ListingOutboxEvent,
  type Negotiation,
  OfferOutboxEvent,
  type Reservation,
} from '@bholtav/db';
import {
  isExpired,
  listingTakesOffers,
  type NegotiationSystemEvent,
  negotiationTransition,
} from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { OrderLifecycleService } from '../orders/order-lifecycle.service.js';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import {
  type ChatBroadcast,
  EMPTY_BROADCAST,
  type OfferBroadcast,
  OfferNotifier,
} from './offer-notifier.service.js';
import { OffersRepository } from './offers.repository.js';

/**
 * The listing events that end a listing's bargaining. Step 19: a live listing rejected by
 * re-moderation or a moderator, and a listing removed by a moderator.
 */
export const LISTING_EVENTS_CLOSING_NEGOTIATIONS: readonly string[] = [
  ListingOutboxEvent.Sold,
  ListingOutboxEvent.Archived,
  ListingOutboxEvent.Expired,
  ListingOutboxEvent.Rejected,
  ListingOutboxEvent.Removed,
];

/** What handling a listing event did. */
export interface ListingEventResult {
  /** Open negotiations closed. */
  readonly closed: number;
  /** The active reservation ended (completed when sold, cancelled otherwise), if any. */
  readonly reservationEnded: boolean;
  /** The listing takes offers again (renewed, …): the event is old and nothing was done. */
  readonly stale: boolean;
}

/** One transaction's work. */
interface Batch {
  readonly stale: boolean;
  readonly closed: number;
  readonly reservationEnded: boolean;
  /** Open negotiations locked (a full batch means there may be more). */
  readonly scanned: number;
  readonly broadcast: OfferBroadcast;
}

const STALE: Batch = {
  stale: true,
  closed: 0,
  reservationEnded: false,
  scanned: 0,
  broadcast: EMPTY_BROADCAST,
};

/**
 * Ends the bargaining of a listing that was sold, deleted, expired, rejected or removed (brief
 * §8.4): every open negotiation is declined (`listing_sold` / `listing_unavailable`), and the
 * active reservation ends `completed` when sold, `cancelled` by `moderation` when a moderator
 * removed the listing (Step 19), and `cancelled` by the seller otherwise. Both members' offer cards
 * update (`offer:updated`); the chats already get the Step 14 notice ("sold" / "removed").
 *
 * Decided by the listing's CURRENT status under its lock, not by the event: a late event for a
 * listing that takes offers again (renewed) does nothing, and when the API already closed
 * everything in the same transaction, there is nothing left to do. Safe to run twice.
 */
@Injectable()
export class OfferListingEventsService {
  private readonly logger = new Logger('OfferListingEvents');

  constructor(
    private readonly repository: OffersRepository,
    private readonly settings: MarketplaceSettingsService,
    private readonly notifier: OfferNotifier,
    private readonly orders: OrderLifecycleService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async handleListingEvent(eventType: string, listingId: string): Promise<ListingEventResult> {
    if (!LISTING_EVENTS_CLOSING_NEGOTIATIONS.includes(eventType)) {
      throw new Error(`Listing event ${eventType} does not close negotiations`);
    }
    const settings = await this.settings.get();
    const batchSize = this.env.OFFER_EXPIRY_BATCH_SIZE;
    let closed = 0;
    let reservationEnded = false;
    for (;;) {
      const batch = await this.repository.primary.transaction(async (tx): Promise<Batch> => {
        const now = await this.repository.now(tx);
        // Lock order: listing → negotiations → reservation (as the API).
        const listing = await this.repository.lockListing(tx, listingId, { skipLocked: false });
        if (listing === undefined || listingTakesOffers(listing.status)) {
          return STALE;
        }
        const event: NegotiationSystemEvent =
          listing.status === 'sold' ? 'listing_sold' : 'listing_unavailable';
        const open = await this.repository.lockOpenNegotiationsOfListing(tx, listingId, batchSize);
        const reservation = await this.repository.lockActiveReservation(tx, listingId);

        const closedRows: Negotiation[] = [];
        for (const negotiation of open) {
          const result = negotiationTransition(
            { status: negotiation.status, proposals: negotiation.proposals },
            event,
            'system',
            {
              maxProposals: settings.maxBuyerProposals,
              expired: isExpired(negotiation.expiresAt, now),
              listingStatus: listing.status,
            },
          );
          if (!result.ok) continue;
          const { transition } = result;
          const row = await this.repository.closeNegotiation(
            tx,
            negotiation,
            {
              status: transition.status,
              declineReason: transition.declineReason,
              offerStatus: transition.currentOfferStatus,
            },
            now,
          );
          await enqueueOfferEvent(tx, OfferOutboxEvent.NegotiationClosed, {
            negotiationId: row.id,
            listingId: row.listingId,
            buyerId: row.buyerId,
            sellerId: row.sellerId,
            status: row.status,
            by: 'system',
            ...(row.declineReason === null ? {} : { declineReason: row.declineReason }),
            ...(negotiation.currentOfferId === null ? {} : { offerId: negotiation.currentOfferId }),
          });
          closedRows.push(row);
        }

        let ended: Reservation | null = null;
        const changed = [...closedRows];
        const orderMessages: ChatBroadcast[] = [];
        if (reservation !== undefined) {
          const sold = listing.status === 'sold';
          // Decided by the current status, whichever event brought us here.
          const cancelledBy = listing.status === 'removed' ? 'moderation' : 'seller';
          ended = await this.repository.endReservation(
            tx,
            reservation.id,
            sold ? 'completed' : 'cancelled',
            sold ? null : cancelledBy,
            now,
          );
          // An open order of this reservation (Step 17) ends with it: a sold listing's order was
          // already paid or completed; a removed / expired one's is cancelled.
          if (!sold) {
            const notice = await this.orders.cancelOpenOrderOfReservation(tx, reservation.id, now);
            if (notice !== null) orderMessages.push(notice);
          }
          const negotiation =
            reservation.negotiationId === null
              ? undefined
              : await this.repository.negotiation(tx, reservation.negotiationId);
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
            changed.push(negotiation);
          }
        }
        return {
          stale: false,
          closed: closedRows.length,
          reservationEnded: ended !== null,
          scanned: open.length,
          broadcast: {
            messages: orderMessages,
            updates: await this.notifier.updates(tx, changed, settings, now),
          },
        };
      });
      // After the commit.
      this.notifier.send(batch.broadcast);
      if (batch.stale) {
        // A later batch can only find the listing taking offers again if it was renewed meanwhile.
        return { closed, reservationEnded, stale: closed === 0 && !reservationEnded };
      }
      closed += batch.closed;
      if (batch.reservationEnded) reservationEnded = true;
      // Nothing closed in a full batch would find the same rows again: stop.
      if (batch.scanned < batchSize || batch.closed === 0) break;
    }
    if (closed > 0 || reservationEnded) {
      this.logger.log(
        `Listing ${listingId} (${eventType}): ${String(closed)} negotiation(s) closed` +
          (reservationEnded ? ', reservation ended' : ''),
      );
    }
    return { closed, reservationEnded, stale: false };
  }
}

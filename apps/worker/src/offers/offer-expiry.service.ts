import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueOfferEvent,
  ListingOutboxEvent,
  type Negotiation,
  OfferOutboxEvent,
} from '@bholtav/db';
import { isExpired, negotiationTransition } from '@bholtav/validation';
import { ENV, type Env } from '../config/env.js';
import { ListingCache } from '../listings/listing-cache.js';
import { OrderLifecycleService } from '../orders/order-lifecycle.service.js';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import {
  type ChatBroadcast,
  type OfferBroadcast,
  OfferNotifier,
} from './offer-notifier.service.js';
import { type DueRow, OffersRepository } from './offers.repository.js';

/** Batches of due rows read per run (the next run, a minute later, continues). */
const MAX_BATCHES_PER_RUN = 20;

/** What one expiry attempt did. */
export type ExpiryOutcome = 'expired' | 'skipped';

/** Result of a sweep. */
export interface ExpirySweepResult {
  /** Rows ended. */
  readonly expired: number;
  /** Due rows left for the next run: busy (locked by a member's action), changed, or failing. */
  readonly skipped: number;
}

/**
 * The bargaining deadlines (brief §2/§8.4), every minute:
 *
 * - Offers: an open negotiation whose pending offer's deadline passed ends `expired` (the offer
 *   too), with an `offer.expired` notice in the chat.
 * - Reservations: an active reservation whose time ran out ends `expired`; the listing returns to
 *   `active` (if still reserved), the reserved buyer gets `offer.reservation_expired` and every
 *   backup buyer (open negotiation on the listing) `offer.listing_available`. Step 17: an unpaid
 *   Secure Pay order is cancelled with its reservation (`OrderLifecycleService`); a
 *   meet-in-person order keeps its reservation until the order's own timers end it.
 *
 * Each row is handled in its own short transaction with the API's lock order (listing → negotiation
 * → reservation) and `SKIP LOCKED`: a row a member is acting on right now is left for the next run,
 * and everything is checked again under the locks with the database clock, so a sweep racing an
 * accept or a withdraw never overwrites it. Running a sweep twice changes nothing more.
 */
@Injectable()
export class OfferExpiryService {
  private readonly logger = new Logger('OfferExpiry');

  constructor(
    private readonly repository: OffersRepository,
    private readonly settings: MarketplaceSettingsService,
    private readonly notifier: OfferNotifier,
    private readonly cache: ListingCache,
    private readonly orders: OrderLifecycleService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Expires the open negotiations whose deadline has passed. */
  async expireOffers(): Promise<ExpirySweepResult> {
    const result = await this.sweep(
      (after, limit) => this.repository.dueNegotiations(after, limit),
      (row) => this.expireNegotiation(row),
    );
    if (result.expired > 0) this.logger.log(`Expired ${String(result.expired)} negotiation(s)`);
    return result;
  }

  /** Ends the active reservations whose time ran out. */
  async expireReservations(): Promise<ExpirySweepResult> {
    const result = await this.sweep(
      (after, limit) => this.repository.dueReservations(after, limit),
      (row) => this.expireReservation(row),
    );
    if (result.expired > 0) this.logger.log(`Expired ${String(result.expired)} reservation(s)`);
    return result;
  }

  /** One negotiation: expired if, under the locks, it is still open and past its deadline. */
  async expireNegotiation(due: DueRow): Promise<ExpiryOutcome> {
    const settings = await this.settings.get();
    const broadcast = await this.repository.primary.transaction(
      async (tx): Promise<OfferBroadcast | null> => {
        const now = await this.repository.now(tx);
        const listing = await this.repository.lockListing(tx, due.listingId, { skipLocked: true });
        if (listing === undefined) return null;
        const negotiation = await this.repository.lockNegotiation(tx, due.id, { skipLocked: true });
        if (negotiation === undefined) return null;
        const result = negotiationTransition(
          { status: negotiation.status, proposals: negotiation.proposals },
          'expire',
          'system',
          {
            maxProposals: settings.maxBuyerProposals,
            expired: isExpired(negotiation.expiresAt, now),
            listingStatus: listing.status,
          },
        );
        // Closed meanwhile (accepted, withdrawn, …) or answered with a new deadline.
        if (!result.ok) return null;
        const { transition } = result;
        const closed = await this.repository.closeNegotiation(
          tx,
          negotiation,
          {
            status: transition.status,
            declineReason: transition.declineReason,
            offerStatus: transition.currentOfferStatus,
          },
          now,
        );
        const message = await this.notifier.systemMessage(tx, closed, 'offer.expired');
        await enqueueOfferEvent(tx, OfferOutboxEvent.NegotiationClosed, {
          negotiationId: closed.id,
          listingId: closed.listingId,
          buyerId: closed.buyerId,
          sellerId: closed.sellerId,
          status: closed.status,
          by: 'system',
          ...(negotiation.currentOfferId === null ? {} : { offerId: negotiation.currentOfferId }),
        });
        return {
          messages: [message],
          updates: await this.notifier.updates(tx, [closed], settings, now),
        };
      },
    );
    if (broadcast === null) return 'skipped';
    this.notifier.send(broadcast);
    return 'expired';
  }

  /**
   * One reservation: expired if, under the locks, it is still active and past its end. A reserved
   * listing becomes active again and its backup buyers are told.
   */
  async expireReservation(due: DueRow): Promise<ExpiryOutcome> {
    const settings = await this.settings.get();
    const outcome = await this.repository.primary.transaction(
      async (tx): Promise<{ broadcast: OfferBroadcast; relisted: boolean } | null> => {
        const now = await this.repository.now(tx);
        const listing = await this.repository.lockListing(tx, due.listingId, { skipLocked: true });
        if (listing === undefined) return null;
        // The reservation's negotiation is accepted (final): it needs no lock.
        const reservation = await this.repository.lockReservation(tx, due.id, { skipLocked: true });
        if (
          reservation === undefined ||
          reservation.status !== 'active' ||
          !isExpired(reservation.expiresAt, now)
        ) {
          return null;
        }
        // Step 17: a reservation with an order ends with its order (lock order: … → order).
        const decision = await this.orders.reservationExpiring(tx, listing, reservation, now);
        if (decision.kind === 'order_owns') return null;
        if (decision.kind === 'cancelled') {
          const { change } = decision;
          return { broadcast: change.broadcast, relisted: change.relisted };
        }
        // Buy now reservations (Step 17) have no negotiation; they always have an order, so this
        // is only reached for one whose order already ended.
        const negotiation =
          reservation.negotiationId === null
            ? undefined
            : await this.repository.negotiation(tx, reservation.negotiationId);
        if (reservation.negotiationId !== null && negotiation === undefined) {
          throw new Error(`Reservation ${reservation.id} has no negotiation`);
        }
        await this.repository.endReservation(tx, reservation.id, 'expired', null, now);

        const messages: ChatBroadcast[] =
          negotiation === undefined
            ? []
            : [await this.notifier.systemMessage(tx, negotiation, 'offer.reservation_expired')];
        let backups: Negotiation[] = [];
        const relisted = await this.repository.releaseListing(tx, listing.id);
        if (relisted) {
          // Back in search: the indexer reads the row (only active listings are indexed).
          await enqueueListingEvent(
            tx,
            ListingOutboxEvent.Updated,
            { id: listing.id, sellerId: listing.sellerId, status: 'active' },
            'reserved',
            { fields: ['status'] },
          );
          backups = await this.repository.openNegotiationsOfListing(tx, listing.id);
          for (const backup of backups) {
            messages.push(await this.notifier.systemMessage(tx, backup, 'offer.listing_available'));
          }
        }
        if (negotiation !== undefined) {
          await enqueueOfferEvent(tx, OfferOutboxEvent.ReservationEnded, {
            negotiationId: negotiation.id,
            listingId: negotiation.listingId,
            buyerId: negotiation.buyerId,
            sellerId: negotiation.sellerId,
            status: negotiation.status,
            by: 'system',
            reservationId: reservation.id,
            reservationStatus: 'expired',
          });
        }
        const changed = negotiation === undefined ? backups : [negotiation, ...backups];
        return {
          relisted,
          broadcast: {
            messages,
            updates: await this.notifier.updates(tx, changed, settings, now),
          },
        };
      },
    );
    if (outcome === null) return 'skipped';
    if (outcome.relisted) await this.cache.invalidate([due.listingId]);
    this.notifier.send(outcome.broadcast);
    return 'expired';
  }

  /**
   * Walks the due rows by deadline (keyset), one transaction per row. A row that fails is logged
   * and left for the next run, so one bad row never blocks the others.
   */
  private async sweep(
    load: (
      after: { readonly expiresAt: Date; readonly id: string } | null,
      limit: number,
    ) => Promise<DueRow[]>,
    handle: (row: DueRow) => Promise<ExpiryOutcome>,
  ): Promise<ExpirySweepResult> {
    const batchSize = this.env.OFFER_EXPIRY_BATCH_SIZE;
    let after: DueRow | null = null;
    let expired = 0;
    let skipped = 0;
    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const rows = await load(after, batchSize);
      for (const row of rows) {
        try {
          if ((await handle(row)) === 'expired') expired += 1;
          else skipped += 1;
        } catch (error) {
          skipped += 1;
          this.logger.error(
            `Could not expire ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (rows.length < batchSize) break;
      after = rows.at(-1) ?? null;
    }
    return { expired, skipped };
  }
}

import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  enqueueListingEvent,
  enqueueOfferEvent,
  ListingOutboxEvent,
  type Negotiation,
  type Offer,
  OfferOutboxEvent,
  type OfferOutboxEventType,
  type Reservation,
  type StoredOfferMessageData,
  type StoredSystemMessageData,
  type Tx,
} from '@bholtav/db';
import {
  type AcceptNegotiationRequest,
  AuthErrorCode,
  type BargainingRole,
  canStartNegotiation,
  checkBuyerRange,
  checkSellerAcceptPrice,
  checkSellerCounter,
  type ChatSystemCode,
  type CounterNegotiationRequest,
  findContactDetails,
  firstOfferOutcome,
  isBelowHiddenMinimum,
  isExpired,
  type ListingOfferState,
  lowestOfferPricePaise,
  type MarketplaceSettings,
  type NegotiationAction,
  negotiationTransition,
  type NegotiationTransition,
  type NegotiationView,
  negotiationWindowStart,
  type NegotiationsPage,
  type NegotiationsQuery,
  OfferErrorCode,
  offerExpiresAt,
  OrderErrorCode,
  reservationExpiresAt,
  type StartNegotiationRequest,
  ValidationMessage,
} from '@bholtav/validation';
import { ChatBroadcaster } from '../chat/chat-broadcaster.js';
import type { MessageRecord } from '../chat/chat.repository.js';
import { ChatService } from '../chat/chat.service.js';
import { lockActiveUser } from '../common/active-user.js';
import { type TimeKeyset, timeKeysetCursor } from '../common/keyset.js';
import { createValidationException } from '../common/validation-exception.js';
import { hashRequest, IDEMPOTENCY_KEY_REUSED } from '../idempotency/idempotency.js';
import { IdempotencyRepository } from '../idempotency/idempotency.repository.js';
import { ListingsCache } from '../listings/listings.cache.js';
import { BlocksService } from '../moderation/blocks.service.js';
import { NewAccountLimitsService } from '../moderation/new-account-limits.service.js';
import { isPublicListing } from '../listings/saved-listing.view.js';
import { cancelUnpaidOrder, lockOpenOrderOfReservation } from '../orders/order-records.js';
import { RateLimiter, type RateLimitRule } from '../rate-limit/rate-limiter.service.js';
import { MarketplaceSettingsService } from './marketplace-settings.service.js';
import { OfferViewsService } from './offer-views.service.js';
import {
  OFFER_ACTION_LIMIT,
  OFFER_KEY_TTL_SECONDS,
  OFFER_START_LIMIT,
  OfferIdempotencyScope,
} from './offers.constants.js';
import { offerError, offerErrorFromDatabase } from './offers.errors.js';
import { type OfferListing, OffersRepository } from './offers.repository.js';
import { negotiationRole } from './offers.view.js';

/** What the idempotency key stores (the view is rebuilt on a replay: it changes over time). */
interface StoredNegotiationResponse {
  readonly negotiationId: string;
}
interface StoredReservationResponse {
  readonly reservationId: string;
}

function isStoredNegotiation(value: unknown): value is StoredNegotiationResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { negotiationId?: unknown }).negotiationId === 'string'
  );
}

function isStoredReservation(value: unknown): value is StoredReservationResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { reservationId?: unknown }).reservationId === 'string'
  );
}

/** The chat notices the API writes (`chat.system.<code>`; expiry notices are the worker's). */
type OfferNoticeCode = Extract<
  ChatSystemCode,
  | 'offer.accepted'
  | 'offer.declined'
  | 'offer.withdrawn'
  | 'offer.listing_available'
  | 'offer.reservation_cancelled'
>;

/** What a committed change has to tell the apps (sent after the commit). */
class ChangeEffects {
  /** New chat messages (offer cards, notices), each for both members of its conversation. */
  readonly messages: { message: MessageRecord; memberIds: readonly [string, string] }[] = [];
  /** Negotiations whose view changed: `offer:updated` to both members. */
  readonly negotiationIds = new Set<string>();
  /** Listings whose reservation changed: every open negotiation's view changed (backup offers). */
  readonly reservationChangedListingIds = new Set<string>();
  /** Listings whose cached public page is stale (status changed). */
  readonly listingIds = new Set<string>();
}

/** The rows of a negotiation change, all locked (listing → negotiation → reservation). */
interface LockedNegotiation {
  readonly listing: OfferListing;
  readonly negotiation: Negotiation;
  readonly reservation: Reservation | undefined;
  readonly role: BargainingRole;
  readonly settings: MarketplaceSettings;
  /** Database clock, read after the locks. */
  readonly now: Date;
}

interface MutationInput<T> {
  readonly userId: string;
  readonly scope: OfferIdempotencyScope;
  readonly path: string;
  readonly body: unknown;
  readonly key: string;
  readonly limit: { readonly bucket: string; readonly rule: RateLimitRule };
  readonly status: number;
  readonly isStored: (value: unknown) => value is T;
  readonly work: (tx: Tx, effects: ChangeEffects) => Promise<T>;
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

/**
 * Bargaining (brief §2 "Bargaining rules" / "After agreement", §8.4; Step 15).
 *
 * Every change runs in ONE transaction:
 * 1. the caller's account (active), the idempotency key (a retry gets the first answer);
 * 2. locks in a fixed order, so concurrent changes never deadlock: the listing
 *    (`SELECT … FOR UPDATE`, which serialises every offer change of a listing), the negotiation,
 *    the listing's active reservation, then conversations;
 * 3. everything is checked again under the locks against the database clock (status, turn,
 *    deadline, listing status, reservation) with the pure rules of @bholtav/validation
 *    (`negotiationTransition`, `checkBuyerRange`, …) and the settings of that moment;
 * 4. offers, negotiation, reservation and listing rows are written (the database checks the state
 *    machine again with triggers and constraints), with the offer card / notices in the chat and
 *    the `offer.*` outbox events.
 * After the commit both members get `chat:message` and `offer:updated`, each with their own view.
 *
 * Never revealed (brief §5): the hidden minimum price. A proposal below it is declined at once and
 * looks to the buyer exactly like a seller's decline.
 */
@Injectable()
export class OffersService {
  private readonly logger = new Logger(OffersService.name);

  constructor(
    private readonly repository: OffersRepository,
    private readonly settings: MarketplaceSettingsService,
    private readonly views: OfferViewsService,
    private readonly idempotency: IdempotencyRepository,
    private readonly chat: ChatService,
    private readonly broadcaster: ChatBroadcaster,
    private readonly listingsCache: ListingsCache,
    private readonly limiter: RateLimiter,
    private readonly blocks: BlocksService,
    private readonly newAccountLimits: NewAccountLimitsService,
  ) {}

  // ---- Reads -----------------------------------------------------------------------------------

  async marketplaceSettings(): Promise<MarketplaceSettings> {
    return this.settings.current();
  }

  /** What the caller can do about offers on a listing (product page: Make offer, banners). */
  async offerState(userId: string, listingId: string): Promise<ListingOfferState> {
    const primary = this.repository.primary;
    const listing = await this.repository.findListing(primary, listingId);
    if (
      listing === undefined ||
      listing.pricePaise === null ||
      !isPublicListing({ status: listing.status, sellerStatus: listing.sellerStatus })
    ) {
      throw offerError(OfferErrorCode.NotFound);
    }
    const settings = await this.settings.current();
    const now = new Date();
    const [reservation, history, open] = await Promise.all([
      this.repository.findActiveReservation(primary, listingId),
      this.repository.buyerHistory(
        primary,
        listingId,
        userId,
        negotiationWindowStart(now, settings),
      ),
      this.repository.findOpenNegotiation(primary, listingId, userId),
    ]);
    const check = canStartNegotiation({
      now,
      isOwnListing: listing.sellerId === userId,
      listingStatus: listing.status,
      openToOffers: listing.openToOffers,
      isReservedBuyer: reservation?.buyerId === userId,
      hasOpenNegotiation: history.hasOpen,
      lastEndedAt: history.lastEndedAt,
      recentNegotiations: history.recentCount,
      oldestRecentCreatedAt: history.oldestRecentCreatedAt,
      settings,
    });
    const reservedForYou = reservation !== undefined && reservation.buyerId === userId;
    return {
      canStart: check.ok,
      reason: check.ok ? null : check.code,
      retryAt: check.ok ? null : (check.retryAt?.toISOString() ?? null),
      minOfferPaise: lowestOfferPricePaise(listing.pricePaise, settings),
      askingPaise: listing.pricePaise,
      minOfferPercent: settings.minOfferPercent,
      maxProposals: settings.maxBuyerProposals,
      openNegotiation:
        open === undefined ? null : ((await this.views.negotiation(userId, open)) ?? null),
      reservedForYou,
      reservationExpiresAt: reservedForYou ? reservation.expiresAt.toISOString() : null,
      isReserved: listing.status === 'reserved',
    };
  }

  /** One negotiation of the caller (404 for anyone else). */
  async get(userId: string, negotiationId: string): Promise<NegotiationView> {
    const row = await this.repository.findNegotiation(this.repository.primary, negotiationId);
    const view = row === undefined ? undefined : await this.views.negotiation(userId, row);
    if (view === undefined) throw offerError(OfferErrorCode.NotFound);
    return view;
  }

  /** The caller's negotiations, recently changed first. */
  async list(userId: string, query: NegotiationsQuery): Promise<NegotiationsPage> {
    const after = decodeCursor(query.cursor);
    const records = await this.repository.pageForUser(
      userId,
      { role: query.role, open: query.open },
      after,
      query.limit + 1,
    );
    const page = records.slice(0, query.limit);
    const views = await this.views.negotiations(
      userId,
      page.map((record) => record.row),
    );
    const last = page.at(-1);
    return {
      items: page.flatMap((record) => {
        const view = views.get(record.row.id);
        return view === undefined ? [] : [view];
      }),
      nextCursor:
        records.length > query.limit && last !== undefined
          ? timeKeysetCursor.encode({ t: last.updatedAtExact, id: last.row.id })
          : null,
    };
  }

  // ---- Buyer: first offer ----------------------------------------------------------------------

  /**
   * The buyer's first offer (round 1): a price range. Refused on the own listing, on listings that
   * are not active or reserved, when "open to offers" is off, for the buyer holding the
   * reservation, with an open negotiation, during the cooldown and over the rolling limit. While
   * the listing is reserved for someone else it is a backup offer. Below the hidden minimum it is
   * declined at once (201 with a declined negotiation, indistinguishable from a seller's decline).
   */
  async start(
    userId: string,
    listingId: string,
    input: StartNegotiationRequest,
    key: string,
  ): Promise<NegotiationView> {
    const { negotiationId } = await this.mutate({
      userId,
      scope: OfferIdempotencyScope.Start,
      path: `/v1/listings/${listingId}/negotiations`,
      body: input,
      key,
      limit: { bucket: 'user:offer-start', rule: OFFER_START_LIMIT },
      status: 201,
      isStored: isStoredNegotiation,
      work: async (tx, effects) => {
        const listing = await this.repository.lockListing(tx, listingId);
        if (
          listing === undefined ||
          !isPublicListing({ status: listing.status, sellerStatus: listing.sellerStatus })
        ) {
          throw offerError(OfferErrorCode.NotFound);
        }
        const reservation = await this.repository.lockActiveReservation(tx, listingId);
        const settings = await this.settings.inTransaction(tx);
        const now = await this.repository.clock(tx);
        const history = await this.repository.buyerHistory(
          tx,
          listingId,
          userId,
          negotiationWindowStart(now, settings),
        );
        const check = canStartNegotiation({
          now,
          isOwnListing: listing.sellerId === userId,
          listingStatus: listing.status,
          openToOffers: listing.openToOffers,
          isReservedBuyer: reservation?.buyerId === userId,
          hasOpenNegotiation: history.hasOpen,
          lastEndedAt: history.lastEndedAt,
          recentNegotiations: history.recentCount,
          oldestRecentCreatedAt: history.oldestRecentCreatedAt,
          settings,
        });
        if (!check.ok) throw offerError(check.code);
        // Step 19: no offers between users when either blocked the other; new accounts start a
        // few negotiations per day.
        await this.blocks.assertCanContact(tx, userId, listing.sellerId);
        await this.newAccountLimits.assert(tx, userId, 'negotiation');
        const asking = listing.pricePaise;
        if (asking === null) throw offerError(OfferErrorCode.ListingUnavailable);
        const rangeError = checkBuyerRange({
          minPaise: input.minPaise,
          maxPaise: input.maxPaise,
          askingPaise: asking,
          settings,
        });
        if (rangeError !== null) throw offerError(rangeError);

        const conversation = await this.repository.lockOrCreateConversation(tx, {
          listingId,
          buyerId: userId,
          sellerId: listing.sellerId,
        });
        assertNoContactDetails(input.message, conversation.dealAcceptedAt);

        const outcome = firstOfferOutcome(
          isBelowHiddenMinimum(input.maxPaise, listing.minPricePaise),
        );
        const declined = outcome.status === 'declined';
        const expiresAt = offerExpiresAt(now, settings);
        // Created open, then pointed at its first offer (and closed at once when auto-declined):
        // the current offer must exist before the negotiation can point at it.
        const created = await this.repository.insertNegotiation(tx, {
          listingId,
          buyerId: userId,
          sellerId: listing.sellerId,
          conversationId: conversation.id,
          status: 'awaiting_seller',
          proposals: 1,
          expiresAt,
        });
        const offer = await this.repository.insertOffer(tx, {
          negotiationId: created.id,
          round: 1,
          kind: 'buyer_range',
          minPaise: input.minPaise,
          maxPaise: input.maxPaise,
          message: input.message ?? null,
          status: outcome.offerStatus,
          expiresAt,
          respondedAt: declined ? now : null,
        });
        const negotiation = await this.repository.updateNegotiation(
          tx,
          created.id,
          declined
            ? {
                currentOfferId: offer.id,
                status: outcome.status,
                declineReason: outcome.declineReason,
                expiresAt: null,
                closedAt: now,
              }
            : { currentOfferId: offer.id },
        );

        await this.offerCard(tx, effects, negotiation, offer, 'buyer');
        if (declined) await this.notice(tx, effects, negotiation, 'offer.declined');
        await this.event(tx, OfferOutboxEvent.NegotiationStarted, negotiation, {
          offerId: offer.id,
          by: 'buyer',
        });
        effects.negotiationIds.add(negotiation.id);
        return { negotiationId: negotiation.id };
      },
    });
    return this.get(userId, negotiationId);
  }

  // ---- Replies ---------------------------------------------------------------------------------

  /**
   * Accept: the seller picks a price inside the buyer's range (`{pricePaise}`), or the buyer
   * accepts the seller's counter (`{}`). In the same transaction the listing becomes reserved for
   * the buyer for `reservationHours`, and contact details may be shared in their chat. Refused
   * while the listing is reserved (a backup offer) or not active.
   */
  async accept(
    userId: string,
    negotiationId: string,
    input: AcceptNegotiationRequest,
    key: string,
  ): Promise<NegotiationView> {
    return this.reply(
      userId,
      negotiationId,
      OfferIdempotencyScope.Accept,
      'accept',
      input,
      key,
      async (tx, effects, locked) => {
        const { listing, negotiation, reservation, role, now, settings } = locked;
        const pricePaise = 'pricePaise' in input ? input.pricePaise : undefined;
        if (role === 'seller' && pricePaise === undefined) throw invalidField('pricePaise');
        if (role === 'buyer' && pricePaise !== undefined) throw invalidField('pricePaise');
        const transition = this.transition(locked, 'accept');
        await this.blocks.assertCanContact(tx, negotiation.buyerId, negotiation.sellerId);
        // The state machine refuses a reserved listing; an active reservation on an "active" listing
        // cannot exist (same transaction), but never reserve twice.
        if (reservation !== undefined) throw offerError(OfferErrorCode.ListingReserved);
        const current = await this.pendingOffer(tx, negotiation);
        let price: number;
        if (role === 'seller') {
          if (pricePaise === undefined || current.minPaise === null || current.maxPaise === null) {
            throw offerError(OfferErrorCode.InvalidState);
          }
          const error = checkSellerAcceptPrice({
            pricePaise,
            minPaise: current.minPaise,
            maxPaise: current.maxPaise,
          });
          if (error !== null) throw offerError(error);
          price = pricePaise;
        } else {
          if (current.pricePaise === null) throw offerError(OfferErrorCode.InvalidState);
          price = current.pricePaise;
        }

        await this.repository.updateOffer(tx, current.id, {
          status: transition.currentOfferStatus,
          acceptedPricePaise: price,
          respondedAt: now,
        });
        const accepted = await this.repository.updateNegotiation(tx, negotiation.id, {
          status: transition.status,
          agreedPricePaise: price,
          expiresAt: null,
          closedAt: now,
        });
        const created = await this.repository.insertReservation(tx, {
          listingId: listing.id,
          buyerId: negotiation.buyerId,
          negotiationId: negotiation.id,
          pricePaise: price,
          status: 'active',
          expiresAt: reservationExpiresAt(now, settings),
        });
        await this.repository.setListingStatus(tx, listing.id, 'reserved');
        await this.listingStatusEvent(tx, listing, 'reserved');
        await this.repository.markDealAccepted(tx, negotiation.conversationId, now);
        await this.notice(tx, effects, accepted, 'offer.accepted');
        await this.event(tx, OfferOutboxEvent.OfferAccepted, accepted, {
          offerId: current.id,
          by: role,
          agreedPricePaise: price,
          reservationId: created.id,
        });
        effects.listingIds.add(listing.id);
        effects.reservationChangedListingIds.add(listing.id);
      },
    );
  }

  /**
   * Counter: the seller answers the buyer's range with one price (above the buyer's maximum, at
   * most the asking price), or the buyer answers the seller's counter with a new range (while
   * proposals remain; the same range rules, and declined at once below the hidden minimum).
   */
  async counter(
    userId: string,
    negotiationId: string,
    input: CounterNegotiationRequest,
    key: string,
  ): Promise<NegotiationView> {
    return this.reply(
      userId,
      negotiationId,
      OfferIdempotencyScope.Counter,
      'counter',
      input,
      key,
      async (tx, effects, locked) => {
        const { listing, negotiation, role, now, settings } = locked;
        if (role === 'seller' && !('pricePaise' in input)) throw invalidField('pricePaise');
        if (role === 'buyer' && !('minPaise' in input)) throw invalidField('minPaise');
        // State, turn, deadline and proposals left first: their errors come before the amounts'.
        const stateCheck = this.transition(locked, 'counter');
        await this.blocks.assertCanContact(tx, negotiation.buyerId, negotiation.sellerId);
        const asking = listing.pricePaise;
        if (asking === null) throw offerError(OfferErrorCode.ListingUnavailable);
        const current = await this.pendingOffer(tx, negotiation);
        const expiresAt = offerExpiresAt(now, settings);

        if ('pricePaise' in input) {
          if (current.maxPaise === null) throw offerError(OfferErrorCode.InvalidState);
          const error = checkSellerCounter({
            pricePaise: input.pricePaise,
            buyerMaxPaise: current.maxPaise,
            askingPaise: asking,
          });
          if (error !== null) throw offerError(error);
          const transition = stateCheck;
          await this.repository.updateOffer(tx, current.id, {
            status: transition.currentOfferStatus,
            respondedAt: now,
          });
          const offer = await this.repository.insertOffer(tx, {
            negotiationId: negotiation.id,
            round: negotiation.proposals,
            kind: 'seller_counter',
            pricePaise: input.pricePaise,
            status: 'pending',
            expiresAt,
          });
          const updated = await this.repository.updateNegotiation(tx, negotiation.id, {
            status: transition.status,
            currentOfferId: offer.id,
            expiresAt,
          });
          await this.offerCard(tx, effects, updated, offer, 'seller');
          await this.event(tx, OfferOutboxEvent.OfferCountered, updated, {
            offerId: offer.id,
            by: 'seller',
          });
          return;
        }

        const rangeError = checkBuyerRange({
          minPaise: input.minPaise,
          maxPaise: input.maxPaise,
          askingPaise: asking,
          settings,
        });
        if (rangeError !== null) throw offerError(rangeError);
        const conversation = await this.repository.lockConversation(tx, negotiation.conversationId);
        if (conversation === undefined) throw new Error('negotiation without conversation');
        assertNoContactDetails(input.message, conversation.dealAcceptedAt);
        const transition = this.transition(locked, 'counter', {
          belowHiddenMinimum: isBelowHiddenMinimum(input.maxPaise, listing.minPricePaise),
        });
        const newStatus = transition.newOffer?.status ?? 'pending';
        await this.repository.updateOffer(tx, current.id, {
          status: transition.currentOfferStatus,
          respondedAt: now,
        });
        const offer = await this.repository.insertOffer(tx, {
          negotiationId: negotiation.id,
          round: transition.proposals,
          kind: 'buyer_range',
          minPaise: input.minPaise,
          maxPaise: input.maxPaise,
          message: input.message ?? null,
          status: newStatus,
          expiresAt,
          respondedAt: newStatus === 'pending' ? null : now,
        });
        const updated = await this.repository.updateNegotiation(tx, negotiation.id, {
          status: transition.status,
          declineReason: transition.declineReason,
          proposals: transition.proposals,
          currentOfferId: offer.id,
          expiresAt: transition.closes ? null : expiresAt,
          closedAt: transition.closes ? now : null,
        });
        await this.offerCard(tx, effects, updated, offer, 'buyer');
        if (transition.closes) {
          await this.notice(tx, effects, updated, 'offer.declined');
          await this.event(tx, OfferOutboxEvent.NegotiationClosed, updated, {
            offerId: offer.id,
            by: 'system',
          });
        } else {
          await this.event(tx, OfferOutboxEvent.OfferCountered, updated, {
            offerId: offer.id,
            by: 'buyer',
          });
        }
      },
    );
  }

  /** The seller declines the buyer's pending range. */
  async decline(userId: string, negotiationId: string, key: string): Promise<NegotiationView> {
    return this.close(userId, negotiationId, OfferIdempotencyScope.Decline, 'decline', key);
  }

  /** The buyer withdraws (their pending range, or while the seller's counter waits for them). */
  async withdraw(userId: string, negotiationId: string, key: string): Promise<NegotiationView> {
    return this.close(userId, negotiationId, OfferIdempotencyScope.Withdraw, 'withdraw', key);
  }

  // ---- Reservations ----------------------------------------------------------------------------

  /**
   * The buyer or the seller cancels the active reservation: the listing is active again, and every
   * buyer with an open (backup) negotiation on it is told in their chat. An order made from the
   * reservation (Step 17) that has not been paid is cancelled with it (`reservation_cancelled`);
   * once paid, the reservation can no longer be cancelled here (409 `order.invalid_state`).
   */
  async cancelReservation(userId: string, reservationId: string, key: string): Promise<void> {
    await this.mutate({
      userId,
      scope: OfferIdempotencyScope.CancelReservation,
      path: `/v1/reservations/${reservationId}/cancel`,
      body: {},
      key,
      limit: { bucket: 'user:offer-action', rule: OFFER_ACTION_LIMIT },
      status: 204,
      isStored: isStoredReservation,
      work: async (tx, effects) => {
        // Members only, checked before any lock: the listing's seller never changes.
        const found = await this.repository.findReservation(tx, reservationId);
        const owner =
          found === undefined ? undefined : await this.repository.findListing(tx, found.listingId);
        const role: BargainingRole | undefined =
          found === undefined || owner === undefined
            ? undefined
            : found.buyerId === userId
              ? 'buyer'
              : owner.sellerId === userId
                ? 'seller'
                : undefined;
        if (found === undefined || role === undefined) {
          throw offerError(OfferErrorCode.ReservationNotFound);
        }
        // Lock order: listing → negotiation (offer reservations only) → reservation → order.
        const listing = await this.repository.lockListing(tx, found.listingId);
        const negotiation =
          found.negotiationId === null
            ? undefined
            : await this.repository.lockNegotiation(tx, found.negotiationId);
        const reservation = await this.repository.lockReservation(tx, reservationId);
        if (
          listing === undefined ||
          (found.negotiationId !== null && negotiation === undefined) ||
          reservation === undefined ||
          reservation.status !== 'active'
        ) {
          throw offerError(OfferErrorCode.ReservationNotFound);
        }
        const order = await lockOpenOrderOfReservation(tx, reservation.id);
        if (
          order !== undefined &&
          order.status !== 'awaiting_meetup' &&
          order.status !== 'awaiting_payment'
        ) {
          // Paid (or disputed): the money is held; the order's own actions apply.
          throw new ConflictException(OrderErrorCode.InvalidState);
        }
        const now = await this.repository.clock(tx);
        const ended = await this.repository.updateReservation(tx, reservation.id, {
          status: 'cancelled',
          cancelledBy: role,
          endedAt: now,
        });
        if (listing.status === 'reserved') {
          await this.repository.setListingStatus(tx, listing.id, 'active');
          await this.listingStatusEvent(tx, listing, 'active');
        }
        const cancelledOrder =
          order === undefined
            ? undefined
            : await cancelUnpaidOrder(tx, order, {
                now,
                reason: 'reservation_cancelled',
                by: role,
              });

        // Notices: the reserved buyer's chat (the order's notice when an order was cancelled), and
        // every backup buyer's chat. Conversations are locked in ID order (as the worker's notices
        // lock them), after the reservation and the order.
        const backups = (await this.repository.openNegotiationsOfListing(tx, listing.id)).filter(
          (row) => row.id !== negotiation?.id,
        );
        const notices: {
          conversationId: string;
          memberIds: readonly [string, string];
          data: StoredSystemMessageData;
        }[] = backups.map((row) => ({
          conversationId: row.conversationId,
          memberIds: [row.buyerId, row.sellerId] as const,
          data: { code: 'offer.listing_available' satisfies OfferNoticeCode, params: {} },
        }));
        if (cancelledOrder !== undefined) {
          notices.push({
            conversationId: cancelledOrder.conversationId,
            memberIds: [cancelledOrder.buyerId, cancelledOrder.sellerId],
            data: {
              code: 'order.cancelled' satisfies ChatSystemCode,
              params: { orderId: cancelledOrder.id },
            },
          });
        } else if (negotiation !== undefined) {
          notices.push({
            conversationId: negotiation.conversationId,
            memberIds: [negotiation.buyerId, negotiation.sellerId],
            data: { code: 'offer.reservation_cancelled' satisfies OfferNoticeCode, params: {} },
          });
        }
        notices.sort((a, b) =>
          a.conversationId < b.conversationId ? -1 : a.conversationId > b.conversationId ? 1 : 0,
        );
        for (const notice of notices) {
          const conversation = await this.repository.lockConversation(tx, notice.conversationId);
          if (conversation === undefined) throw new Error('notice without conversation');
          const message = await this.repository.insertSystemMessage(
            tx,
            conversation.id,
            notice.data,
          );
          effects.messages.push({ message, memberIds: notice.memberIds });
        }
        if (negotiation !== undefined) {
          await this.event(tx, OfferOutboxEvent.ReservationEnded, negotiation, {
            by: role,
            reservationId: ended.id,
            reservationStatus: ended.status,
          });
          effects.negotiationIds.add(negotiation.id);
        }
        effects.reservationChangedListingIds.add(listing.id);
        effects.listingIds.add(listing.id);
        return { reservationId: ended.id };
      },
    });
  }

  // ---- Internals -------------------------------------------------------------------------------

  /** Decline (seller) or withdraw (buyer): the negotiation ends, with a notice in the chat. */
  private close(
    userId: string,
    negotiationId: string,
    scope: OfferIdempotencyScope,
    action: 'decline' | 'withdraw',
    key: string,
  ): Promise<NegotiationView> {
    return this.reply(
      userId,
      negotiationId,
      scope,
      action,
      {},
      key,
      async (tx, effects, locked) => {
        const { negotiation, role, now } = locked;
        const transition = this.transition(locked, action);
        const current = await this.pendingOffer(tx, negotiation);
        await this.repository.updateOffer(tx, current.id, {
          status: transition.currentOfferStatus,
          respondedAt: now,
        });
        const closed = await this.repository.updateNegotiation(tx, negotiation.id, {
          status: transition.status,
          declineReason: transition.declineReason,
          expiresAt: null,
          closedAt: now,
        });
        await this.notice(
          tx,
          effects,
          closed,
          action === 'decline' ? 'offer.declined' : 'offer.withdrawn',
        );
        await this.event(tx, OfferOutboxEvent.NegotiationClosed, closed, {
          offerId: current.id,
          by: role,
        });
      },
    );
  }

  /** A member's reply to a negotiation: locks, then `work`; answers with the caller's view. */
  private async reply(
    userId: string,
    negotiationId: string,
    scope: OfferIdempotencyScope,
    action: string,
    body: unknown,
    key: string,
    work: (tx: Tx, effects: ChangeEffects, locked: LockedNegotiation) => Promise<void>,
  ): Promise<NegotiationView> {
    await this.mutate({
      userId,
      scope,
      path: `/v1/negotiations/${negotiationId}/${action}`,
      body,
      key,
      limit: { bucket: 'user:offer-action', rule: OFFER_ACTION_LIMIT },
      status: 200,
      isStored: isStoredNegotiation,
      work: async (tx, effects) => {
        const locked = await this.lockNegotiation(tx, userId, negotiationId);
        await work(tx, effects, locked);
        effects.negotiationIds.add(negotiationId);
        return { negotiationId };
      },
    });
    return this.get(userId, negotiationId);
  }

  /**
   * Locks the negotiation's rows in the fixed order (listing → negotiation → active reservation)
   * and reads the settings and the clock after the locks. Non-members: 404.
   */
  private async lockNegotiation(
    tx: Tx,
    userId: string,
    negotiationId: string,
  ): Promise<LockedNegotiation> {
    // The listing is locked first, so it is found without a lock (it never changes).
    const found = await this.repository.findNegotiation(tx, negotiationId);
    if (found === undefined || negotiationRole(found, userId) === undefined) {
      throw offerError(OfferErrorCode.NotFound);
    }
    const listing = await this.repository.lockListing(tx, found.listingId);
    const negotiation = await this.repository.lockNegotiation(tx, negotiationId);
    const role = negotiation === undefined ? undefined : negotiationRole(negotiation, userId);
    if (listing === undefined || negotiation === undefined || role === undefined) {
      throw offerError(OfferErrorCode.NotFound);
    }
    const reservation = await this.repository.lockActiveReservation(tx, listing.id);
    const settings = await this.settings.inTransaction(tx);
    const now = await this.repository.clock(tx);
    return { listing, negotiation, reservation, role, settings, now };
  }

  /** The state machine's verdict for the caller's action under the locks (throws its error). */
  private transition(
    locked: LockedNegotiation,
    action: NegotiationAction,
    extra: { readonly belowHiddenMinimum?: boolean } = {},
  ): NegotiationTransition {
    const { negotiation, listing, settings, now, role } = locked;
    const result = negotiationTransition(
      { status: negotiation.status, proposals: negotiation.proposals },
      action,
      role,
      {
        maxProposals: settings.maxBuyerProposals,
        expired: isExpired(negotiation.expiresAt, now),
        listingStatus: listing.status,
        ...extra,
      },
    );
    if (!result.ok) throw offerError(result.code);
    return result.transition;
  }

  /** The negotiation's pending offer (the one replies answer). */
  private async pendingOffer(tx: Tx, negotiation: Negotiation): Promise<Offer> {
    const current =
      negotiation.currentOfferId === null
        ? undefined
        : (await this.repository.offersByIds(tx, [negotiation.currentOfferId])).get(
            negotiation.currentOfferId,
          );
    if (current?.status !== 'pending') throw offerError(OfferErrorCode.InvalidState);
    return current;
  }

  /** The offer card of a new proposal / counter, from its author, in the negotiation's chat. */
  private async offerCard(
    tx: Tx,
    effects: ChangeEffects,
    negotiation: Negotiation,
    offer: Offer,
    author: BargainingRole,
  ): Promise<void> {
    const conversation = await this.repository.lockConversation(tx, negotiation.conversationId);
    if (conversation === undefined) throw new Error('negotiation without conversation');
    const data: StoredOfferMessageData = {
      negotiationId: negotiation.id,
      offerId: offer.id,
      round: offer.round,
      kind: offer.kind,
      ...(offer.minPaise === null ? {} : { minPaise: offer.minPaise }),
      ...(offer.maxPaise === null ? {} : { maxPaise: offer.maxPaise }),
      ...(offer.pricePaise === null ? {} : { pricePaise: offer.pricePaise }),
      ...(offer.message === null ? {} : { message: offer.message }),
    };
    const message = await this.repository.insertOfferCard(
      tx,
      conversation,
      author === 'buyer' ? negotiation.buyerId : negotiation.sellerId,
      author === 'buyer' ? 'seller' : 'buyer',
      data,
    );
    effects.messages.push({ message, memberIds: [negotiation.buyerId, negotiation.sellerId] });
  }

  /** A system notice (`chat.system.<code>`) in the negotiation's chat. */
  private async notice(
    tx: Tx,
    effects: ChangeEffects,
    negotiation: Negotiation,
    code: OfferNoticeCode,
  ): Promise<void> {
    const conversation = await this.repository.lockConversation(tx, negotiation.conversationId);
    if (conversation === undefined) throw new Error('negotiation without conversation');
    const message = await this.repository.insertSystemMessage(tx, conversation.id, {
      code,
      params: {},
    });
    effects.messages.push({ message, memberIds: [negotiation.buyerId, negotiation.sellerId] });
  }

  /**
   * `listing.updated` for a reserve / release: search indexing re-reads the row (reserved listings
   * are not searchable, brief §8.15); without prices it raises no price-drop alert.
   */
  private async listingStatusEvent(
    tx: Tx,
    listing: OfferListing,
    status: 'active' | 'reserved',
  ): Promise<void> {
    await enqueueListingEvent(
      tx,
      ListingOutboxEvent.Updated,
      { id: listing.id, sellerId: listing.sellerId, status },
      listing.status,
      { fields: ['status'] },
    );
  }

  private async event(
    tx: Tx,
    type: OfferOutboxEventType,
    negotiation: Negotiation,
    extra: Omit<
      Parameters<typeof enqueueOfferEvent>[2],
      'negotiationId' | 'listingId' | 'buyerId' | 'sellerId' | 'status' | 'declineReason'
    >,
  ): Promise<void> {
    await enqueueOfferEvent(tx, type, {
      negotiationId: negotiation.id,
      listingId: negotiation.listingId,
      buyerId: negotiation.buyerId,
      sellerId: negotiation.sellerId,
      status: negotiation.status,
      ...(negotiation.declineReason === null ? {} : { declineReason: negotiation.declineReason }),
      ...extra,
    });
  }

  /**
   * One change in one transaction: rate limit, account check, idempotency key, `work` (which takes
   * the locks), then the broadcasts after the commit. A retry with the same key gets the stored
   * answer and broadcasts nothing (the first request did).
   */
  private async mutate<T>(input: MutationInput<T>): Promise<T> {
    await this.limiter.consume(input.limit.bucket, input.userId, input.limit.rule);
    const keyInput = {
      userId: input.userId,
      scope: input.scope,
      key: input.key,
      requestHash: hashRequest('POST', input.path, input.body),
      ttlSeconds: OFFER_KEY_TTL_SECONDS,
    };
    const effects = new ChangeEffects();
    let outcome: { readonly value: T; readonly replay: boolean };
    try {
      outcome = await this.repository.primary.transaction(async (tx) => {
        if (!(await lockActiveUser(tx, input.userId, 'key share'))) {
          throw new UnauthorizedException(AuthErrorCode.Unauthenticated);
        }
        const claim = await this.idempotency.claim(tx, keyInput);
        if (claim.kind === 'mismatch')
          throw new UnprocessableEntityException(IDEMPOTENCY_KEY_REUSED);
        if (claim.kind === 'replay') {
          if (!input.isStored(claim.body))
            throw new Error(`stored ${input.scope} response is invalid`);
          return { value: claim.body, replay: true };
        }
        const value = await input.work(tx, effects);
        await this.idempotency.complete(tx, keyInput, input.status, value);
        return { value, replay: false };
      });
    } catch (error) {
      throw offerErrorFromDatabase(error) ?? error;
    }
    if (!outcome.replay) await this.afterCommit(effects);
    return outcome.value;
  }

  /**
   * Tells the apps about a committed change: stale listing pages are dropped from the cache, then
   * each member gets the new chat messages and the changed negotiations as THEY see them. Best
   * effort: a failure is logged (apps resync on reconnect), never turned into an error.
   */
  private async afterCommit(effects: ChangeEffects): Promise<void> {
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
        for (const row of await this.repository.openNegotiationsOfListing(
          this.repository.primary,
          listingId,
        )) {
          ids.add(row.id);
        }
      }
      const rows = await this.repository.negotiationsByIds(this.repository.primary, [...ids]);
      const negotiationsByMember = new Map<string, Negotiation[]>();
      for (const row of rows) {
        for (const memberId of [row.buyerId, row.sellerId]) {
          negotiationsByMember.set(memberId, [...(negotiationsByMember.get(memberId) ?? []), row]);
        }
      }
      for (const [memberId, memberRows] of negotiationsByMember) {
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
        `Offer broadcast failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Before a deal, an offer note must not share contact details (brief §5, same rule as chat). */
function assertNoContactDetails(message: string | undefined, dealAcceptedAt: Date | null): void {
  if (message !== undefined && dealAcceptedAt === null && findContactDetails(message).length > 0) {
    throw offerError(OfferErrorCode.ContactDetailsBlocked);
  }
}

/** The body has the other side's form (e.g. a buyer sending a price to accept). */
function invalidField(field: string): ReturnType<typeof createValidationException> {
  return createValidationException([{ message: ValidationMessage.Invalid, path: [field] }]);
}

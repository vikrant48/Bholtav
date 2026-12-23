import {
  type ListingStatus,
  OFFER_STATUSES as SHARED_NEGOTIATION_STATUSES,
  type OfferStatus,
} from '@bholtav/shared-types';
import { z } from 'zod';

/*
 * Bargaining rules (Step 15, brief §2 "Bargaining rules" and §8.4) as PURE functions: no database,
 * no clock (the caller passes `now`, from the database clock on the server). The API service and
 * the worker apply them under row locks; the apps use them for live form validation.
 *
 * - A negotiation is one buyer + the seller on one listing. One round = one buyer proposal + the
 *   seller's reply. Every buyer proposal (the first offer and every counter back) is a price RANGE.
 * - Every number comes from `MarketplaceSettings` (stored in the database), never from here.
 * - The listing's hidden minimum price is only ever an INPUT of `isBelowHiddenMinimum`; nothing
 *   here returns or describes it. An auto-decline looks exactly like a manual decline to the buyer.
 */

/** Statuses of a negotiation (`OfferStatus` in @bholtav/shared-types). */
export const NEGOTIATION_STATUSES = SHARED_NEGOTIATION_STATUSES;
export type NegotiationStatus = OfferStatus;

/** A negotiation waiting for someone's reply. Every other status is final. */
export const OPEN_NEGOTIATION_STATUSES = ['awaiting_seller', 'awaiting_buyer'] as const;
export type OpenNegotiationStatus = (typeof OPEN_NEGOTIATION_STATUSES)[number];

/** Why a negotiation was declined (stored). `below_minimum` is never shown to the buyer. */
export const NEGOTIATION_DECLINE_REASONS = [
  'by_seller',
  'below_minimum',
  'listing_sold',
  'listing_unavailable',
] as const;
export type NegotiationDeclineReason = (typeof NEGOTIATION_DECLINE_REASONS)[number];

/**
 * Why a negotiation was declined, as shown to a member: `declined` (by the seller or
 * automatically: the two are never told apart for the buyer), or the listing was sold / became
 * unavailable.
 */
export const NEGOTIATION_CLOSED_REASONS = [
  'declined',
  'listing_sold',
  'listing_unavailable',
] as const;
export type NegotiationClosedReason = (typeof NEGOTIATION_CLOSED_REASONS)[number];

/** One step of a negotiation: a buyer's range proposal or a seller's counter (one price). */
export const PROPOSAL_KINDS = ['buyer_range', 'seller_counter'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

/** Status of one proposal / counter (`offers.status`). Only `pending` changes. */
export const PROPOSAL_STATUSES = [
  'pending',
  'accepted',
  'countered',
  'declined',
  'expired',
  'withdrawn',
  'superseded',
] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

/** Status of a reservation. Only `active` changes. */
export const RESERVATION_STATUSES = ['active', 'completed', 'expired', 'cancelled'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** A member's side of a negotiation. */
export type BargainingRole = 'buyer' | 'seller';
/** Who acts on a negotiation: a member, or the system (expiry job, listing changes). */
export type NegotiationActor = BargainingRole | 'system';

/**
 * What a member can do (endpoints `POST /v1/negotiations/{id}/<action>`):
 * - seller (awaiting_seller): accept (a price inside the range), counter (one price), decline;
 * - buyer (awaiting_buyer): accept (the counter), counter (a new range), withdraw;
 * - buyer (awaiting_seller): withdraw.
 */
export const OFFER_ACTIONS = ['accept', 'counter', 'decline', 'withdraw'] as const;
export type OfferAction = (typeof OFFER_ACTIONS)[number];

/** What the system does to a negotiation. */
export const NEGOTIATION_SYSTEM_EVENTS = ['expire', 'listing_sold', 'listing_unavailable'] as const;
export type NegotiationSystemEvent = (typeof NEGOTIATION_SYSTEM_EVENTS)[number];

export type NegotiationAction = OfferAction | NegotiationSystemEvent;

/** Longest note a buyer may add to a proposal (characters, after trimming). */
export const MAX_OFFER_MESSAGE_LENGTH = 500;

/** Error codes of the offer endpoints (besides validation errors). Clients translate them. */
export const OfferErrorCode = {
  /** No such negotiation / listing, or the caller is not a member. */
  NotFound: 'offer.not_found',
  /** The negotiation is not in a state that allows this (closed, or not the caller's turn). */
  InvalidState: 'offer.invalid_state',
  /** The pending offer's deadline has passed (even if the expiry job has not run yet). */
  Expired: 'offer.expired',
  /** The caller's side cannot do this (e.g. a buyer declining, a seller withdrawing). */
  NotAllowed: 'offer.not_allowed',
  /** A seller cannot make an offer on their own listing. */
  OwnListing: 'offer.own_listing',
  /** The listing is not active or reserved (e.g. sold). */
  ListingUnavailable: 'offer.listing_unavailable',
  /** The seller does not take offers on this listing ("open to offers" is off). */
  NotOpenToOffers: 'offer.not_open_to_offers',
  /** The listing is reserved: no deal can be accepted until the reservation ends. */
  ListingReserved: 'offer.listing_reserved',
  /** The buyer already has an open negotiation on this listing. */
  AlreadyNegotiating: 'offer.already_negotiating',
  /** Too soon after the buyer's last negotiation ended (see `retryAt`). */
  Cooldown: 'offer.cooldown',
  /** Too many negotiations on this listing in the rolling window (see `retryAt`). */
  LimitReached: 'offer.limit_reached',
  /** The buyer has used every proposal of this negotiation. */
  MaxRounds: 'offer.max_rounds',
  /** The range maximum is above the asking price. */
  RangeAboveAsking: 'offer.range_above_asking',
  /** The range minimum is below the minimum offer (a % of the asking price, NOT the hidden minimum). */
  RangeBelowMinimum: 'offer.range_below_minimum',
  /** Not a valid range (minimum above maximum, not whole rupees, …). */
  RangeInvalid: 'offer.range_invalid',
  /** A seller counter must be above the buyer's maximum and at most the asking price. */
  CounterOutOfRange: 'offer.counter_out_of_range',
  /** The seller's accepted price must be inside the buyer's range. */
  AcceptPriceOutOfRange: 'offer.accept_price_out_of_range',
  /** No such reservation, or the caller is not its buyer or seller, or it has ended. */
  ReservationNotFound: 'offer.reservation_not_found',
  /** The offer message shares contact details before a deal (same code as chat). */
  ContactDetailsBlocked: 'chat.contact_details_blocked',
} as const;
export type OfferErrorCode = (typeof OfferErrorCode)[keyof typeof OfferErrorCode];

/** The configurable marketplace numbers clients may know (`GET /v1/settings/marketplace`). */
export const marketplaceSettingsSchema = z
  .object({
    /** A range minimum must be at least this % of the asking price. */
    minOfferPercent: z.number().int().min(1).max(100),
    /** Buyer proposals per negotiation (the first offer counts). */
    maxBuyerProposals: z.number().int().min(1),
    /** A pending offer or counter expires after this many hours. */
    offerExpiryHours: z.number().int().min(1),
    /** An accepted deal reserves the listing for this many hours. */
    reservationHours: z.number().int().min(1),
    /** Hours after a decline, expiry or withdraw before the buyer may start again. */
    negotiationCooldownHours: z.number().int().min(0),
    /** Negotiations per buyer and listing within `negotiationWindowDays` (rolling). */
    maxNegotiationsPerWindow: z.number().int().min(1),
    negotiationWindowDays: z.number().int().min(1),
  })
  .meta({ id: 'MarketplaceSettings' });
export type MarketplaceSettings = z.output<typeof marketplaceSettingsSchema>;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const PAISE_PER_RUPEE = 100;

function addMs(from: Date, ms: number): Date {
  return new Date(from.getTime() + ms);
}

/** The deadline of an offer or counter made at `from`. */
export function offerExpiresAt(from: Date, settings: MarketplaceSettings): Date {
  return addMs(from, settings.offerExpiryHours * HOUR_MS);
}

/** The end of a reservation made at `from`. */
export function reservationExpiresAt(from: Date, settings: MarketplaceSettings): Date {
  return addMs(from, settings.reservationHours * HOUR_MS);
}

/** Start of the rolling window in which a buyer's negotiations on one listing are counted. */
export function negotiationWindowStart(now: Date, settings: MarketplaceSettings): Date {
  return addMs(now, -settings.negotiationWindowDays * DAY_MS);
}

/** Whether a deadline has passed (`expiresAt <= now`). No deadline never expires. */
export function isExpired(expiresAt: Date | string | null, now: Date): boolean {
  if (expiresAt === null) return false;
  const time = typeof expiresAt === 'string' ? Date.parse(expiresAt) : expiresAt.getTime();
  return time <= now.getTime();
}

/**
 * The minimum offer: `minOfferPercent`% of the asking price, rounded UP to the paisa. A range
 * minimum below it is refused (`offer.range_below_minimum`).
 */
export function minimumOfferPaise(askingPaise: number, settings: MarketplaceSettings): number {
  return Math.floor((askingPaise * settings.minOfferPercent + 99) / 100);
}

/**
 * The lowest price a buyer can type: the minimum offer rounded up to whole rupees (offer prices are
 * whole rupees). Never above the asking price (asking prices are whole rupees too).
 */
export function lowestOfferPricePaise(askingPaise: number, settings: MarketplaceSettings): number {
  const minimum = minimumOfferPaise(askingPaise, settings);
  return Math.min(askingPaise, Math.ceil(minimum / PAISE_PER_RUPEE) * PAISE_PER_RUPEE);
}

function isWholeRupees(paise: number): boolean {
  return Number.isSafeInteger(paise) && paise > 0 && paise % PAISE_PER_RUPEE === 0;
}

/** Codes the range / price rules return. */
export type OfferRuleError =
  | typeof OfferErrorCode.RangeInvalid
  | typeof OfferErrorCode.RangeAboveAsking
  | typeof OfferErrorCode.RangeBelowMinimum
  | typeof OfferErrorCode.CounterOutOfRange
  | typeof OfferErrorCode.AcceptPriceOutOfRange;

/**
 * A buyer proposal (first offer or counter back): `min <= max`, `max <= asking price` (the CURRENT
 * asking price), `min >= minimumOfferPaise`. Returns null when valid. Says nothing about the
 * hidden minimum (see `isBelowHiddenMinimum`).
 */
export function checkBuyerRange(input: {
  readonly minPaise: number;
  readonly maxPaise: number;
  readonly askingPaise: number;
  readonly settings: MarketplaceSettings;
}): OfferRuleError | null {
  const { minPaise, maxPaise, askingPaise, settings } = input;
  if (!isWholeRupees(minPaise) || !isWholeRupees(maxPaise) || minPaise > maxPaise) {
    return OfferErrorCode.RangeInvalid;
  }
  if (maxPaise > askingPaise) return OfferErrorCode.RangeAboveAsking;
  if (minPaise < minimumOfferPaise(askingPaise, settings)) return OfferErrorCode.RangeBelowMinimum;
  return null;
}

/**
 * Whether a proposal is auto-declined: its maximum is below the listing's hidden minimum (null =
 * no hidden minimum). The result must only ever decide the outcome; never tell the buyer why.
 */
export function isBelowHiddenMinimum(maxPaise: number, hiddenMinPaise: number | null): boolean {
  return hiddenMinPaise !== null && maxPaise < hiddenMinPaise;
}

/** A seller counter: one price, above the buyer's maximum and at most the asking price. */
export function checkSellerCounter(input: {
  readonly pricePaise: number;
  readonly buyerMaxPaise: number;
  readonly askingPaise: number;
}): OfferRuleError | null {
  const { pricePaise, buyerMaxPaise, askingPaise } = input;
  if (!isWholeRupees(pricePaise) || pricePaise <= buyerMaxPaise || pricePaise > askingPaise) {
    return OfferErrorCode.CounterOutOfRange;
  }
  return null;
}

/** The price a seller accepts must be inside the buyer's range. */
export function checkSellerAcceptPrice(input: {
  readonly pricePaise: number;
  readonly minPaise: number;
  readonly maxPaise: number;
}): OfferRuleError | null {
  const { pricePaise, minPaise, maxPaise } = input;
  if (!isWholeRupees(pricePaise) || pricePaise < minPaise || pricePaise > maxPaise) {
    return OfferErrorCode.AcceptPriceOutOfRange;
  }
  return null;
}

/** Listing statuses that take offers (backup offers while reserved). */
export function listingTakesOffers(status: ListingStatus): boolean {
  return status === 'active' || status === 'reserved';
}

/**
 * Whether a negotiation is a BACKUP offer: the listing is reserved for another buyer. Computed,
 * never stored. The seller cannot accept a backup offer while the reservation lasts.
 */
export function isBackupNegotiation(input: {
  readonly listingStatus: ListingStatus;
  readonly reservedBuyerId: string | null;
  readonly buyerId: string;
}): boolean {
  return input.listingStatus === 'reserved' && input.reservedBuyerId !== input.buyerId;
}

export type StartCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: OfferErrorCode;
      /** When the buyer may try again (cooldown, rolling limit); null when it will not change. */
      readonly retryAt: Date | null;
    };

/**
 * Whether a buyer may start a negotiation on a listing (brief §2, §8.4), in this order:
 * own listing → listing not active/reserved → not open to offers → the buyer holds the listing's
 * active reservation → already an open negotiation → cooldown after the last decline / expiry /
 * withdraw → rolling limit per window.
 *
 * - `lastEndedAt`: `closed_at` of the buyer's newest negotiation on this listing that ended
 *   declined, expired or withdrawn (null if none).
 * - `recentNegotiations`: the buyer's negotiations on this listing created since
 *   `negotiationWindowStart(now)`; `oldestRecentCreatedAt` the oldest of them (for `retryAt`).
 */
export function canStartNegotiation(input: {
  readonly now: Date;
  readonly isOwnListing: boolean;
  readonly listingStatus: ListingStatus;
  readonly openToOffers: boolean;
  readonly isReservedBuyer: boolean;
  readonly hasOpenNegotiation: boolean;
  readonly lastEndedAt: Date | null;
  readonly recentNegotiations: number;
  readonly oldestRecentCreatedAt: Date | null;
  readonly settings: MarketplaceSettings;
}): StartCheck {
  const { now, settings } = input;
  const refuse = (code: OfferErrorCode, retryAt: Date | null = null): StartCheck => ({
    ok: false,
    code,
    retryAt,
  });
  if (input.isOwnListing) return refuse(OfferErrorCode.OwnListing);
  if (!listingTakesOffers(input.listingStatus)) return refuse(OfferErrorCode.ListingUnavailable);
  if (!input.openToOffers) return refuse(OfferErrorCode.NotOpenToOffers);
  if (input.isReservedBuyer) return refuse(OfferErrorCode.NotAllowed);
  if (input.hasOpenNegotiation) return refuse(OfferErrorCode.AlreadyNegotiating);
  if (input.lastEndedAt !== null) {
    const retryAt = addMs(input.lastEndedAt, settings.negotiationCooldownHours * HOUR_MS);
    if (retryAt.getTime() > now.getTime()) return refuse(OfferErrorCode.Cooldown, retryAt);
  }
  if (input.recentNegotiations >= settings.maxNegotiationsPerWindow) {
    const retryAt =
      input.oldestRecentCreatedAt === null
        ? null
        : addMs(input.oldestRecentCreatedAt, settings.negotiationWindowDays * DAY_MS);
    return refuse(
      OfferErrorCode.LimitReached,
      retryAt !== null && retryAt.getTime() > now.getTime() ? retryAt : null,
    );
  }
  return { ok: true };
}

/** What the state machine needs to know about a negotiation. */
export interface NegotiationState {
  readonly status: NegotiationStatus;
  /** Buyer proposals so far (the first offer is 1). */
  readonly proposals: number;
}

/** Facts read under lock (or from the latest data, for `allowedActions`). */
export interface TransitionContext {
  /** `MarketplaceSettings.maxBuyerProposals`. */
  readonly maxProposals: number;
  /** The pending offer's deadline has passed (`isExpired(negotiation.expiresAt, now)`). */
  readonly expired: boolean;
  readonly listingStatus: ListingStatus;
  /** Buyer counter only: the new range's maximum is below the hidden minimum (auto-decline). */
  readonly belowHiddenMinimum?: boolean;
}

/** The writes a valid action leads to. */
export interface NegotiationTransition {
  readonly status: NegotiationStatus;
  /** Set iff `status` is `declined`. */
  readonly declineReason: NegotiationDeclineReason | null;
  /** The new proposal count. */
  readonly proposals: number;
  /** The new status of the pending offer (`negotiations.current_offer_id`). */
  readonly currentOfferStatus: ProposalStatus;
  /** A new offer row to insert (a counter), and its status. */
  readonly newOffer: {
    readonly kind: ProposalKind;
    readonly status: 'pending' | 'declined';
  } | null;
  /** The negotiation is closed (final status). */
  readonly closes: boolean;
  /** A deal: reserve the listing for the buyer, set the conversation's deal_accepted_at. */
  readonly accepts: boolean;
}

export type TransitionResult =
  | { readonly ok: true; readonly transition: NegotiationTransition }
  | { readonly ok: false; readonly code: OfferErrorCode };

const isOpen = (status: NegotiationStatus): status is OpenNegotiationStatus =>
  status === 'awaiting_seller' || status === 'awaiting_buyer';

const isSystemEvent = (action: NegotiationAction): action is NegotiationSystemEvent =>
  (NEGOTIATION_SYSTEM_EVENTS as readonly string[]).includes(action);

/** Whether this kind of actor may ever take this action. */
function actorMayTake(action: NegotiationAction, actor: NegotiationActor): boolean {
  if (isSystemEvent(action)) return actor === 'system';
  switch (action) {
    case 'accept':
    case 'counter':
      return actor === 'buyer' || actor === 'seller';
    case 'decline':
      return actor === 'seller';
    case 'withdraw':
      return actor === 'buyer';
  }
}

/** Whose turn it is for an open negotiation. */
function onTurn(
  status: OpenNegotiationStatus,
  action: OfferAction,
  actor: BargainingRole,
): boolean {
  if (action === 'withdraw') return actor === 'buyer';
  return status === (actor === 'seller' ? 'awaiting_seller' : 'awaiting_buyer');
}

function ok(transition: NegotiationTransition): TransitionResult {
  return { ok: true, transition };
}

function fail(code: OfferErrorCode): TransitionResult {
  return { ok: false, code };
}

function close(
  state: NegotiationState,
  status: NegotiationStatus,
  currentOfferStatus: ProposalStatus,
  declineReason: NegotiationDeclineReason | null = null,
): TransitionResult {
  return ok({
    status,
    declineReason,
    proposals: state.proposals,
    currentOfferStatus,
    newOffer: null,
    closes: true,
    accepts: status === 'accepted',
  });
}

/**
 * The negotiation state machine (brief §2, §8.4). Covers every (status × action × actor):
 *
 * | status          | seller                      | buyer                                  | system                    |
 * |-----------------|-----------------------------|----------------------------------------|---------------------------|
 * | awaiting_seller | accept → accepted           | withdraw → withdrawn                   | expire → expired          |
 * |                 | counter → awaiting_buyer    | accept / counter → offer.invalid_state | listing_sold /            |
 * |                 | decline → declined          |                                        | listing_unavailable →     |
 * | awaiting_buyer  | accept / counter / decline  | accept → accepted                      |   declined (that reason)  |
 * |                 |   → offer.invalid_state     | counter → awaiting_seller (proposals+1;|                           |
 * |                 |                             |   max → offer.max_rounds; below hidden |                           |
 * |                 |                             |   minimum → declined / below_minimum)  |                           |
 * |                 |                             | withdraw → withdrawn                   |                           |
 * | closed (final)  | offer.invalid_state         | offer.invalid_state                    | offer.invalid_state       |
 *
 * Checked first: an actor that can never take the action (buyer decline, seller withdraw, a member
 * using a system event, the system using a member action) → `offer.not_allowed`. A member action
 * on an expired pending offer → `offer.expired`; `expire` before the deadline →
 * `offer.invalid_state`. Accept needs an active listing (`offer.listing_reserved` while reserved:
 * a backup offer cannot be accepted; `offer.listing_unavailable` otherwise); counter needs an
 * active or reserved listing. Decline and withdraw are always possible while open.
 *
 * Range / price rules are separate (`checkBuyerRange`, `checkSellerCounter`,
 * `checkSellerAcceptPrice`) and checked by the caller as well.
 */
export function negotiationTransition(
  state: NegotiationState,
  action: NegotiationAction,
  actor: NegotiationActor,
  context: TransitionContext,
): TransitionResult {
  if (!actorMayTake(action, actor)) return fail(OfferErrorCode.NotAllowed);
  const { status } = state;
  if (!isOpen(status)) return fail(OfferErrorCode.InvalidState);

  if (isSystemEvent(action)) {
    switch (action) {
      case 'expire':
        return context.expired
          ? close(state, 'expired', 'expired')
          : fail(OfferErrorCode.InvalidState);
      case 'listing_sold':
        return close(state, 'declined', 'declined', 'listing_sold');
      case 'listing_unavailable':
        return close(state, 'declined', 'declined', 'listing_unavailable');
    }
  }

  // A member action: actorMayTake ruled out 'system'.
  const role: BargainingRole = actor === 'seller' ? 'seller' : 'buyer';
  if (context.expired) return fail(OfferErrorCode.Expired);
  if (!onTurn(status, action, role)) return fail(OfferErrorCode.InvalidState);

  switch (action) {
    case 'accept':
      if (context.listingStatus === 'reserved') return fail(OfferErrorCode.ListingReserved);
      if (context.listingStatus !== 'active') return fail(OfferErrorCode.ListingUnavailable);
      return close(state, 'accepted', 'accepted');
    case 'decline':
      return close(state, 'declined', 'declined', 'by_seller');
    case 'withdraw':
      return close(state, 'withdrawn', 'withdrawn');
    case 'counter': {
      if (!listingTakesOffers(context.listingStatus)) {
        return fail(OfferErrorCode.ListingUnavailable);
      }
      if (role === 'seller') {
        return ok({
          status: 'awaiting_buyer',
          declineReason: null,
          proposals: state.proposals,
          currentOfferStatus: 'countered',
          newOffer: { kind: 'seller_counter', status: 'pending' },
          closes: false,
          accepts: false,
        });
      }
      if (state.proposals >= context.maxProposals) return fail(OfferErrorCode.MaxRounds);
      if (context.belowHiddenMinimum === true) {
        return ok({
          status: 'declined',
          declineReason: 'below_minimum',
          proposals: state.proposals + 1,
          currentOfferStatus: 'countered',
          newOffer: { kind: 'buyer_range', status: 'declined' },
          closes: true,
          accepts: false,
        });
      }
      return ok({
        status: 'awaiting_seller',
        declineReason: null,
        proposals: state.proposals + 1,
        currentOfferStatus: 'countered',
        newOffer: { kind: 'buyer_range', status: 'pending' },
        closes: false,
        accepts: false,
      });
    }
  }
}

/**
 * The actions a member can take now (shown as buttons; `Negotiation.allowedActions`). Exactly the
 * actions `negotiationTransition` accepts with this context.
 */
export function allowedOfferActions(
  state: NegotiationState,
  role: BargainingRole,
  context: Omit<TransitionContext, 'belowHiddenMinimum'>,
): OfferAction[] {
  return OFFER_ACTIONS.filter((action) => negotiationTransition(state, action, role, context).ok);
}

/** The status a first offer gets: declined at once below the hidden minimum. */
export function firstOfferOutcome(belowHiddenMinimum: boolean): {
  readonly status: NegotiationStatus;
  readonly declineReason: NegotiationDeclineReason | null;
  readonly offerStatus: ProposalStatus;
} {
  return belowHiddenMinimum
    ? { status: 'declined', declineReason: 'below_minimum', offerStatus: 'declined' }
    : { status: 'awaiting_seller', declineReason: null, offerStatus: 'pending' };
}

/**
 * The closed reason a member sees. `by_seller` and `below_minimum` are both just `declined`, so a
 * buyer can never learn that the hidden minimum was the reason. Null unless declined.
 */
export function visibleClosedReason(
  declineReason: NegotiationDeclineReason | null,
): NegotiationClosedReason | null {
  switch (declineReason) {
    case null:
      return null;
    case 'by_seller':
    case 'below_minimum':
      return 'declined';
    case 'listing_sold':
    case 'listing_unavailable':
      return declineReason;
  }
}

/** "Declined automatically": shown to the seller only, never to the buyer. */
export function declinedAutomaticallyFor(
  role: BargainingRole,
  declineReason: NegotiationDeclineReason | null,
): boolean {
  return role === 'seller' && declineReason === 'below_minimum';
}

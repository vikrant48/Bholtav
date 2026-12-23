import type { Listing, Negotiation, Offer, Reservation } from '@bholtav/db';
import {
  allowedOfferActions,
  type BargainingRole,
  type ChatOffer,
  declinedAutomaticallyFor,
  isBackupNegotiation,
  isExpired,
  type NegotiationView,
  type OfferAction,
  type OfferView,
  OPEN_NEGOTIATION_STATUSES,
  type ReservationView,
  visibleClosedReason,
} from '@bholtav/validation';

/*
 * Views of bargaining rows (Step 15), built field by field for ONE member: each member gets their
 * own view (role, allowed actions). Never the listing's hidden minimum price: a decline below it
 * is a plain `declined` for the buyer; only the seller's view says `declinedAutomatically`.
 */

/** What a view depends on besides the rows. */
export interface OfferViewContext {
  readonly listingStatus: Listing['status'];
  /** The buyer of the listing's active reservation, if any. */
  readonly reservedBuyerId: string | null;
  /** `MarketplaceSettings.maxBuyerProposals`. */
  readonly maxProposals: number;
  readonly now: Date;
}

/** The user's side of the negotiation, or undefined when they are not a member. */
export function negotiationRole(
  negotiation: Pick<Negotiation, 'buyerId' | 'sellerId'>,
  userId: string,
): BargainingRole | undefined {
  if (negotiation.buyerId === userId) return 'buyer';
  if (negotiation.sellerId === userId) return 'seller';
  return undefined;
}

export function isOpenNegotiation(negotiation: Pick<Negotiation, 'status'>): boolean {
  return (OPEN_NEGOTIATION_STATUSES as readonly string[]).includes(negotiation.status);
}

/** A backup offer: open while the listing is reserved for another buyer. */
export function isBackup(
  negotiation: Pick<Negotiation, 'status' | 'buyerId'>,
  context: Pick<OfferViewContext, 'listingStatus' | 'reservedBuyerId'>,
): boolean {
  return (
    isOpenNegotiation(negotiation) &&
    isBackupNegotiation({
      listingStatus: context.listingStatus,
      reservedBuyerId: context.reservedBuyerId,
      buyerId: negotiation.buyerId,
    })
  );
}

/** The buttons of the member now: exactly what the state machine accepts. */
export function allowedActionsFor(
  negotiation: Pick<Negotiation, 'status' | 'proposals' | 'expiresAt'>,
  role: BargainingRole,
  context: OfferViewContext,
): OfferAction[] {
  if (!isOpenNegotiation(negotiation)) return [];
  return allowedOfferActions(
    { status: negotiation.status, proposals: negotiation.proposals },
    role,
    {
      maxProposals: context.maxProposals,
      expired: isExpired(negotiation.expiresAt, context.now),
      listingStatus: context.listingStatus,
    },
  );
}

export function toOfferView(offer: Offer): OfferView {
  return {
    id: offer.id,
    round: offer.round,
    kind: offer.kind,
    minPaise: offer.minPaise,
    maxPaise: offer.maxPaise,
    pricePaise: offer.pricePaise,
    message: offer.message,
    status: offer.status,
    acceptedPricePaise: offer.acceptedPricePaise,
    createdAt: offer.createdAt.toISOString(),
    expiresAt: offer.expiresAt.toISOString(),
    respondedAt: offer.respondedAt?.toISOString() ?? null,
  };
}

export function toReservationView(reservation: Reservation): ReservationView {
  return {
    id: reservation.id,
    status: reservation.status,
    expiresAt: reservation.expiresAt.toISOString(),
    endedAt: reservation.endedAt?.toISOString() ?? null,
  };
}

/** A negotiation as one of its members sees it. */
export function toNegotiationView(
  negotiation: Negotiation,
  offerRows: readonly Offer[],
  reservation: Reservation | undefined,
  role: BargainingRole,
  context: OfferViewContext,
): NegotiationView {
  return {
    id: negotiation.id,
    listingId: negotiation.listingId,
    conversationId: negotiation.conversationId,
    role,
    status: negotiation.status,
    closedReason:
      negotiation.status === 'declined' ? visibleClosedReason(negotiation.declineReason) : null,
    declinedAutomatically: declinedAutomaticallyFor(role, negotiation.declineReason),
    proposals: negotiation.proposals,
    maxProposals: context.maxProposals,
    isBackup: isBackup(negotiation, context),
    agreedPricePaise: negotiation.agreedPricePaise,
    expiresAt: negotiation.expiresAt?.toISOString() ?? null,
    createdAt: negotiation.createdAt.toISOString(),
    updatedAt: negotiation.updatedAt.toISOString(),
    closedAt: negotiation.closedAt?.toISOString() ?? null,
    offers: offerRows.map(toOfferView),
    allowedActions: allowedActionsFor(negotiation, role, context),
    reservation: reservation === undefined ? null : toReservationView(reservation),
  };
}

/**
 * The live state of an offer card in the chat, for one member. Actions only on the negotiation's
 * pending (current) offer; a seller sees whether the decline was automatic, a buyer never does.
 */
export function toChatOffer(
  offer: Offer,
  negotiation: Negotiation,
  role: BargainingRole,
  context: OfferViewContext,
): ChatOffer {
  const isCurrent = negotiation.currentOfferId === offer.id;
  const pending = offer.status === 'pending';
  return {
    negotiationId: negotiation.id,
    offerId: offer.id,
    round: offer.round,
    maxRounds: context.maxProposals,
    kind: offer.kind,
    minPaise: offer.minPaise,
    maxPaise: offer.maxPaise,
    pricePaise: offer.pricePaise,
    message: offer.message,
    status: offer.status,
    acceptedPricePaise: offer.acceptedPricePaise,
    declinedAutomatically:
      isCurrent && offer.status === 'declined'
        ? declinedAutomaticallyFor(role, negotiation.declineReason)
        : false,
    negotiationStatus: negotiation.status,
    expiresAt: pending ? offer.expiresAt.toISOString() : null,
    isBackup: isBackup(negotiation, context),
    allowedActions: isCurrent && pending ? allowedActionsFor(negotiation, role, context) : [],
  };
}

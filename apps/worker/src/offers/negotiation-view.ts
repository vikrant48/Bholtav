import type { Negotiation, Offer, Reservation } from '@bholtav/db';
import type { ListingStatus } from '@bholtav/shared-types';
import {
  allowedOfferActions,
  type BargainingRole,
  declinedAutomaticallyFor,
  isBackupNegotiation,
  isExpired,
  type MarketplaceSettings,
  type NegotiationView,
  type OfferView,
  OPEN_NEGOTIATION_STATUSES,
  type ReservationView,
  visibleClosedReason,
} from '@bholtav/validation';

/** What a member's view of a negotiation is built from (read in the transaction of the change). */
export interface NegotiationViewInput {
  readonly negotiation: Negotiation;
  /** Its offers, oldest first. */
  readonly offers: readonly Offer[];
  /** The reservation its acceptance made, if any. */
  readonly reservation: Reservation | null;
  readonly listingStatus: ListingStatus;
  /** Buyer of the listing's ACTIVE reservation (any negotiation), if any. */
  readonly reservedBuyerId: string | null;
  readonly settings: MarketplaceSettings;
  /** The database clock of the transaction. */
  readonly now: Date;
}

function iso(value: Date): string {
  return value.toISOString();
}

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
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
    createdAt: iso(offer.createdAt),
    expiresAt: iso(offer.expiresAt),
    respondedAt: isoOrNull(offer.respondedAt),
  };
}

export function toReservationView(reservation: Reservation): ReservationView {
  return {
    id: reservation.id,
    status: reservation.status,
    expiresAt: iso(reservation.expiresAt),
    endedAt: isoOrNull(reservation.endedAt),
  };
}

function isOpen(negotiation: Negotiation): boolean {
  return (OPEN_NEGOTIATION_STATUSES as readonly string[]).includes(negotiation.status);
}

/**
 * A negotiation as one member sees it (`offer:updated` payload), the same shape the API returns.
 * The hidden minimum price is never part of it: an auto-decline is a plain `declined` for the
 * buyer (`closedReason`), and only the seller gets `declinedAutomatically`.
 */
export function negotiationView(
  input: NegotiationViewInput,
  role: BargainingRole,
): NegotiationView {
  const { negotiation, settings, now } = input;
  const open = isOpen(negotiation);
  const state = { status: negotiation.status, proposals: negotiation.proposals };
  return {
    id: negotiation.id,
    listingId: negotiation.listingId,
    conversationId: negotiation.conversationId,
    role,
    status: negotiation.status,
    closedReason: visibleClosedReason(negotiation.declineReason),
    declinedAutomatically: declinedAutomaticallyFor(role, negotiation.declineReason),
    proposals: negotiation.proposals,
    maxProposals: settings.maxBuyerProposals,
    isBackup:
      open &&
      isBackupNegotiation({
        listingStatus: input.listingStatus,
        reservedBuyerId: input.reservedBuyerId,
        buyerId: negotiation.buyerId,
      }),
    agreedPricePaise: negotiation.agreedPricePaise,
    expiresAt: isoOrNull(negotiation.expiresAt),
    createdAt: iso(negotiation.createdAt),
    updatedAt: iso(negotiation.updatedAt),
    closedAt: isoOrNull(negotiation.closedAt),
    offers: input.offers.map(toOfferView),
    allowedActions: open
      ? allowedOfferActions(state, role, {
          maxProposals: settings.maxBuyerProposals,
          expired: isExpired(negotiation.expiresAt, now),
          listingStatus: input.listingStatus,
        })
      : [],
    reservation: input.reservation === null ? null : toReservationView(input.reservation),
  };
}

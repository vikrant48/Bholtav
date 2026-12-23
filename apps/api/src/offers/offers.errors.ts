import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type HttpException,
  NotFoundException,
} from '@nestjs/common';
import { OfferErrorCode } from '@bholtav/validation';

/**
 * The HTTP error of an offer rule code (the body's `message` is the code; clients translate it):
 * - 404: no such negotiation / reservation, or the caller is not a member;
 * - 403: the caller's side can never do this (`offer.not_allowed`);
 * - 400: the amounts or the note break a rule (range, counter price, accept price, contact details);
 * - 409: everything that depends on the current state (closed, not your turn, expired, reserved,
 *   listing unavailable, cooldown, limits, …).
 */
export function offerError(code: OfferErrorCode): HttpException {
  switch (code) {
    case OfferErrorCode.NotFound:
    case OfferErrorCode.ReservationNotFound:
      return new NotFoundException(code);
    case OfferErrorCode.NotAllowed:
      return new ForbiddenException(code);
    case OfferErrorCode.RangeAboveAsking:
    case OfferErrorCode.RangeBelowMinimum:
    case OfferErrorCode.RangeInvalid:
    case OfferErrorCode.CounterOutOfRange:
    case OfferErrorCode.AcceptPriceOutOfRange:
    case OfferErrorCode.ContactDetailsBlocked:
      return new BadRequestException(code);
    case OfferErrorCode.InvalidState:
    case OfferErrorCode.Expired:
    case OfferErrorCode.OwnListing:
    case OfferErrorCode.ListingUnavailable:
    case OfferErrorCode.NotOpenToOffers:
    case OfferErrorCode.ListingReserved:
    case OfferErrorCode.AlreadyNegotiating:
    case OfferErrorCode.Cooldown:
    case OfferErrorCode.LimitReached:
    case OfferErrorCode.MaxRounds:
      return new ConflictException(code);
  }
}

/** SQLSTATE and constraint of a PostgreSQL error (drizzle wraps it in `cause`). */
export function postgresErrorOf(
  error: unknown,
): { readonly code: string; readonly constraint: string | undefined } | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === 'object' && current !== null; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return undefined;
}

/**
 * The offer error a database constraint stands for, when a concurrent change got there first
 * despite the checks under lock (defence in depth): undefined for anything else (a bug: 500).
 */
export function offerErrorFromDatabase(error: unknown): HttpException | undefined {
  const postgres = postgresErrorOf(error);
  if (postgres === undefined) return undefined;
  switch (postgres.constraint) {
    case 'negotiations_open_listing_buyer_key':
      return offerError(OfferErrorCode.AlreadyNegotiating);
    case 'reservations_active_listing_key':
    case 'reservations_negotiation_key':
      return offerError(OfferErrorCode.ListingReserved);
    case 'negotiations_status_transition_check':
    case 'offers_pending_negotiation_key':
    case 'offers_status_transition_check':
    case 'reservations_status_transition_check':
      return offerError(OfferErrorCode.InvalidState);
    case 'negotiations_proposals_transition_check':
      return offerError(OfferErrorCode.MaxRounds);
    default:
      return undefined;
  }
}

import { z } from 'zod';
import {
  MAX_OFFER_MESSAGE_LENGTH,
  NEGOTIATION_CLOSED_REASONS,
  NEGOTIATION_STATUSES,
  OFFER_ACTIONS,
  OfferErrorCode,
  PROPOSAL_KINDS,
  PROPOSAL_STATUSES,
  RESERVATION_STATUSES,
} from './bargaining.js';
import { ValidationMessage } from './messages.js';
import { priceSchema } from './money.js';
import { cursorPageSchema, paginationQuerySchema } from './pagination.js';

/*
 * Offers / bargaining endpoints (Step 15). Rules: bargaining.ts. Every POST needs an
 * `Idempotency-Key` header. Only the buyer and the seller of a negotiation can see or act on it
 * (anyone else gets `offer.not_found`).
 *
 * - GET  /v1/settings/marketplace            → MarketplaceSettings (public)
 * - GET  /v1/listings/{id}/offer-state       → ListingOfferState
 * - POST /v1/listings/{id}/negotiations      → 201 Negotiation (StartNegotiationRequest)
 * - POST /v1/negotiations/{id}/accept        → Negotiation (seller {pricePaise}, buyer {})
 * - POST /v1/negotiations/{id}/counter       → Negotiation (seller {pricePaise}, buyer range)
 * - POST /v1/negotiations/{id}/decline       → Negotiation (seller)
 * - POST /v1/negotiations/{id}/withdraw      → Negotiation (buyer)
 * - GET  /v1/negotiations/{id}               → Negotiation
 * - GET  /v1/me/negotiations                 → NegotiationsPage
 * - POST /v1/reservations/{id}/cancel        → 204 (buyer or seller)
 *
 * Never in any payload (brief §5): the hidden minimum price. A buyer never learns that a decline
 * was automatic (`closedReason` is `declined` either way; `declinedAutomatically` is the seller's).
 */

const timestampSchema = z.iso.datetime({ offset: true });

/** The optional note of a buyer proposal: trimmed, 1..MAX_OFFER_MESSAGE_LENGTH characters. */
export const offerMessageSchema = z
  .string({ error: ValidationMessage.Invalid })
  .trim()
  .min(1, { error: ValidationMessage.Invalid })
  .max(MAX_OFFER_MESSAGE_LENGTH, { error: ValidationMessage.OfferMessageTooLong });

/**
 * A buyer proposal: a range in paise (whole rupees) and an optional note. The server also checks
 * the range against the listing (`checkBuyerRange`) and refuses notes with contact details while
 * no deal is accepted (`chat.contact_details_blocked`).
 */
function buyerRangeSchema() {
  return z
    .strictObject(
      {
        minPaise: priceSchema,
        maxPaise: priceSchema,
        message: offerMessageSchema.optional(),
      },
      { error: ValidationMessage.Invalid },
    )
    .refine((range) => range.minPaise <= range.maxPaise, {
      error: ValidationMessage.OfferRangeInvalid,
      path: ['maxPaise'],
    });
}

/** POST /v1/listings/{id}/negotiations: the buyer's first offer. */
export const startNegotiationSchema = buyerRangeSchema().meta({ id: 'StartNegotiationRequest' });
export type StartNegotiationRequest = z.output<typeof startNegotiationSchema>;

/** POST /v1/negotiations/{id}/counter by the buyer: a new range (counter back). */
export const buyerCounterSchema = buyerRangeSchema().meta({ id: 'BuyerCounterRequest' });
export type BuyerCounterRequest = z.output<typeof buyerCounterSchema>;

/** POST /v1/negotiations/{id}/counter by the seller: one price (buyer max < price ≤ asking). */
export const sellerCounterSchema = z
  .strictObject({ pricePaise: priceSchema }, { error: ValidationMessage.Invalid })
  .meta({ id: 'SellerCounterRequest' });
export type SellerCounterRequest = z.output<typeof sellerCounterSchema>;

/** POST /v1/negotiations/{id}/counter: the seller's or the buyer's form, by the caller's role. */
export const counterNegotiationSchema = z
  .union([sellerCounterSchema, buyerCounterSchema], { error: ValidationMessage.Invalid })
  .meta({ id: 'CounterNegotiationRequest' });
export type CounterNegotiationRequest = z.output<typeof counterNegotiationSchema>;

/** POST /v1/negotiations/{id}/accept by the seller: a price inside the buyer's range. */
export const sellerAcceptSchema = z
  .strictObject({ pricePaise: priceSchema }, { error: ValidationMessage.Invalid })
  .meta({ id: 'SellerAcceptRequest' });
export type SellerAcceptRequest = z.output<typeof sellerAcceptSchema>;

/** POST /v1/negotiations/{id}/accept by the buyer: accepts the seller's counter as it is. */
export const buyerAcceptSchema = z
  .strictObject({}, { error: ValidationMessage.Invalid })
  .meta({ id: 'BuyerAcceptRequest' });
export type BuyerAcceptRequest = z.output<typeof buyerAcceptSchema>;

/** POST /v1/negotiations/{id}/accept: the seller's or the buyer's form, by the caller's role. */
export const acceptNegotiationSchema = z
  .union([sellerAcceptSchema, buyerAcceptSchema], { error: ValidationMessage.Invalid })
  .meta({ id: 'AcceptNegotiationRequest' });
export type AcceptNegotiationRequest = z.output<typeof acceptNegotiationSchema>;

/** POST /v1/reservations/{id}/cancel (no body fields). */
export const cancelReservationSchema = z
  .strictObject({}, { error: ValidationMessage.Invalid })
  .meta({ id: 'CancelReservationRequest' });
export type CancelReservationRequest = z.output<typeof cancelReservationSchema>;

/** One proposal or counter of a negotiation. Amounts in paise. */
export const offerViewSchema = z
  .object({
    id: z.uuid(),
    /** The buyer proposal number it belongs to (1..maxProposals). */
    round: z.number().int().min(1),
    kind: z.enum(PROPOSAL_KINDS),
    /** buyer_range only. */
    minPaise: z.number().int().positive().nullable(),
    maxPaise: z.number().int().positive().nullable(),
    /** seller_counter only. */
    pricePaise: z.number().int().positive().nullable(),
    /** buyer_range only, optional. */
    message: z.string().nullable(),
    status: z.enum(PROPOSAL_STATUSES),
    /** Set when accepted: the agreed price. */
    acceptedPricePaise: z.number().int().positive().nullable(),
    createdAt: timestampSchema,
    expiresAt: timestampSchema,
    /** When it stopped being pending. */
    respondedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'OfferView' });
export type OfferView = z.output<typeof offerViewSchema>;

/** The reservation made by an accepted negotiation. */
export const reservationViewSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(RESERVATION_STATUSES),
    expiresAt: timestampSchema,
    endedAt: timestampSchema.nullable(),
  })
  .meta({ id: 'ReservationView' });
export type ReservationView = z.output<typeof reservationViewSchema>;

/** A negotiation as seen by one of its members (each gets their own view). */
export const negotiationSchema = z
  .object({
    id: z.uuid(),
    listingId: z.uuid(),
    conversationId: z.uuid(),
    /** The caller's side. */
    role: z.enum(['buyer', 'seller']),
    status: z.enum(NEGOTIATION_STATUSES),
    /** Set when declined: `declined` (by the seller or automatically), or the listing's fate. */
    closedReason: z.enum(NEGOTIATION_CLOSED_REASONS).nullable(),
    /** Seller only: declined automatically (below the hidden minimum). Always false for buyers. */
    declinedAutomatically: z.boolean(),
    /** Buyer proposals so far, and the most there can be. */
    proposals: z.number().int().min(1),
    maxProposals: z.number().int().min(1),
    /** A backup offer: the listing is reserved for another buyer (the seller cannot accept it). */
    isBackup: z.boolean(),
    /** Set when accepted. */
    agreedPricePaise: z.number().int().positive().nullable(),
    /** Deadline of the pending offer or counter; null once closed. */
    expiresAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    closedAt: timestampSchema.nullable(),
    /** Oldest first. */
    offers: z.array(offerViewSchema),
    /** What the caller can do now (buttons): see `allowedOfferActions`. */
    allowedActions: z.array(z.enum(OFFER_ACTIONS)),
    /** The reservation of an accepted negotiation. */
    reservation: reservationViewSchema.nullable(),
  })
  .meta({ id: 'Negotiation' });
export type NegotiationView = z.output<typeof negotiationSchema>;

/** GET /v1/me/negotiations: the caller's negotiations, recently changed first. */
export const negotiationsPageSchema = cursorPageSchema(negotiationSchema).meta({
  id: 'NegotiationsPage',
});
export type NegotiationsPage = z.output<typeof negotiationsPageSchema>;

/** GET /v1/me/negotiations query: `role` (both when absent), `open=true|false`, cursor, limit. */
export const negotiationsQuerySchema = paginationQuerySchema.extend({
  role: z.enum(['buyer', 'seller'], { error: ValidationMessage.EnumInvalid }).optional(),
  open: z
    .enum(['true', 'false'], { error: ValidationMessage.EnumInvalid })
    .transform((value) => value === 'true')
    .optional(),
});
export type NegotiationsQuery = z.output<typeof negotiationsQuerySchema>;

/** GET /v1/listings/{id}/offer-state: what the caller can do about offers on a listing. */
export const listingOfferStateSchema = z
  .object({
    /** The caller may start a negotiation now. */
    canStart: z.boolean(),
    /** Why not (an `offer.*` code), when `canStart` is false. */
    reason: z.enum(OfferErrorCode).nullable(),
    /** Cooldown / rolling limit: when the caller may try again. */
    retryAt: timestampSchema.nullable(),
    /** The lowest range minimum accepted (whole rupees, `lowestOfferPricePaise`). */
    minOfferPaise: z.number().int().positive(),
    /** The current asking price (the range maximum's cap). */
    askingPaise: z.number().int().positive(),
    /** `MarketplaceSettings.minOfferPercent`, for the hint. */
    minOfferPercent: z.number().int().min(1).max(100),
    /** `MarketplaceSettings.maxBuyerProposals`. */
    maxProposals: z.number().int().min(1),
    /** The caller's open negotiation on this listing (as buyer), if any. */
    openNegotiation: negotiationSchema.nullable(),
    /** The listing is reserved for the caller ("Buy now" stays available to them, Step 17). */
    reservedForYou: z.boolean(),
    /** End of the caller's reservation, when `reservedForYou`. */
    reservationExpiresAt: timestampSchema.nullable(),
    /** The listing is reserved (for anyone): new offers are backup offers. */
    isReserved: z.boolean(),
  })
  .meta({ id: 'ListingOfferState' });
export type ListingOfferState = z.output<typeof listingOfferStateSchema>;

/**
 * `data` of an offer card message as stored (`messages.data`): the values at the time the offer
 * was made. The live state comes from the offers tables (`ChatMessage.offer`).
 */
export const offerMessageDataSchema = z.object({
  negotiationId: z.uuid(),
  offerId: z.uuid(),
  round: z.number().int().min(1),
  kind: z.enum(PROPOSAL_KINDS),
  minPaise: z.number().int().positive().optional(),
  maxPaise: z.number().int().positive().optional(),
  pricePaise: z.number().int().positive().optional(),
  message: z.string().optional(),
});
export type OfferMessageData = z.output<typeof offerMessageDataSchema>;

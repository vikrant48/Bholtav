import type { OfferStatus } from '@bholtav/shared-types';
import type { Db, Tx } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';
import type { NegotiationDeclineReason, ReservationStatus } from './schema/offers.js';

/**
 * Outbox events about bargaining (Step 15). Written by the API and the worker in the transaction
 * that changes a negotiation or reservation; routed by the worker to its `offer-events` queue
 * (apps/worker/src/outbox). Step 16 sends push notifications from there.
 *
 * Live delivery to open apps does not wait for these events: the API (or worker) broadcasts
 * `offer:updated` and `chat:message` right after the commit.
 *
 * Payload: `OfferEventPayload`. Never the hidden minimum price: an auto-decline only carries
 * `declineReason: 'below_minimum'`, and consumers must not show it to the buyer.
 */
export const OfferOutboxEvent = {
  /** A buyer started a negotiation (first offer; also when it was auto-declined at once). */
  NegotiationStarted: 'offer.negotiation_started',
  /** The seller countered, or the buyer countered back. Extra: `offerId`, `by`. */
  OfferCountered: 'offer.countered',
  /** A deal: the listing is reserved for the buyer. Extra: `agreedPricePaise`, `reservationId`. */
  OfferAccepted: 'offer.accepted',
  /** A negotiation ended without a deal (declined, expired, withdrawn). Extra: `declineReason`. */
  NegotiationClosed: 'offer.negotiation_closed',
  /** A reservation ended (completed, expired, cancelled). Extra: `reservationId`, `reservationStatus`. */
  ReservationEnded: 'offer.reservation_ended',
} as const;
export type OfferOutboxEventType = (typeof OfferOutboxEvent)[keyof typeof OfferOutboxEvent];

/** Payload of every `offer.*` event. */
export interface OfferEventPayload {
  readonly negotiationId: string;
  readonly listingId: string;
  readonly buyerId: string;
  readonly sellerId: string;
  /** The negotiation's status after the change. */
  readonly status: OfferStatus;
  readonly offerId?: string;
  /**
   * Who made the change (the actor). Set on every event since Step 15; the Step 16 push pipeline
   * picks the recipients from it. Optional so that older events still parse.
   */
  readonly by?: 'buyer' | 'seller' | 'system';
  readonly declineReason?: NegotiationDeclineReason;
  readonly agreedPricePaise?: number;
  readonly reservationId?: string;
  readonly reservationStatus?: ReservationStatus;
}

/** Records an offer event in the outbox (call it inside the transaction of the change). */
export function enqueueOfferEvent(
  db: Db | Tx,
  eventType: OfferOutboxEventType,
  payload: OfferEventPayload,
): Promise<string> {
  return enqueueOutboxEvent(db, {
    aggregateType: 'negotiation',
    aggregateId: payload.negotiationId,
    eventType,
    payload: { ...payload },
  });
}

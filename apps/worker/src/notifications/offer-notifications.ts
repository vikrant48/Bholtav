import { type OfferEventPayload, OfferOutboxEvent, type OfferOutboxEventType } from '@bholtav/db';
import type {
  NotificationContent,
  OfferNotificationData,
  OfferNotificationType,
} from '@bholtav/validation';
import type { OfferEventContext, OpenNegotiationBuyer } from './notifications.repository.js';

/** One notification an offer event leads to. */
export interface OfferNotice {
  readonly userId: string;
  readonly content: NotificationContent;
}

type Actor = 'buyer' | 'seller' | 'system';

/** Who made the change: the event's `by`, or derived from the database state for older events. */
export function offerEventActor(
  eventType: OfferOutboxEventType,
  payload: Pick<OfferEventPayload, 'by' | 'status' | 'declineReason'>,
  context: Pick<OfferEventContext, 'offer' | 'reservation'>,
): Actor {
  if (payload.by !== undefined) return payload.by;
  switch (eventType) {
    case OfferOutboxEvent.NegotiationStarted:
      return 'buyer';
    case OfferOutboxEvent.OfferCountered:
      return context.offer?.kind === 'seller_counter' ? 'seller' : 'buyer';
    case OfferOutboxEvent.OfferAccepted:
      // The seller accepts a buyer's range; the buyer accepts a seller's counter.
      return context.offer?.kind === 'seller_counter' ? 'buyer' : 'seller';
    case OfferOutboxEvent.NegotiationClosed:
      if (payload.status === 'withdrawn') return 'buyer';
      return payload.status === 'declined' && payload.declineReason === 'by_seller'
        ? 'seller'
        : 'system';
    case OfferOutboxEvent.ReservationEnded: {
      // A reservation ended by moderation (Step 19) counts as the system's doing.
      const by = context.reservation?.cancelledBy;
      return by === 'buyer' || by === 'seller' ? by : 'system';
    }
  }
}

/**
 * The notifications of one offer event (Step 16), from the event and the state when the job runs.
 * The recipient is the other member of the change:
 *
 * - negotiation started → seller `offer.received` (none for an auto-declined first offer: the
 *   buyer saw it at once, and the seller has nothing to answer);
 * - countered / accepted → the other member;
 * - closed: declined by the seller → buyer `offer.declined` (plain; never for an automatic
 *   decline, which the buyer must not learn about as such); withdrawn → seller; expired → both;
 *   listing sold / unavailable → none (the chat has a notice);
 * - reservation ended (not completed) → the reserved buyer `offer.reservation_ended` unless they
 *   cancelled it themselves, and, when the listing is active again, every backup buyer
 *   `offer.listing_available`.
 *
 * Buyers never get the buyer range fields or a decline reason; nobody gets the hidden minimum.
 */
export function offerNotifications(
  eventType: OfferOutboxEventType,
  payload: OfferEventPayload,
  context: OfferEventContext,
  backups: readonly OpenNegotiationBuyer[] = [],
): OfferNotice[] {
  const actor = offerEventActor(eventType, payload, context);
  const base = {
    negotiationId: payload.negotiationId,
    conversationId: context.conversationId,
    listingId: payload.listingId,
    listingTitle: context.listingTitle,
  };
  const toBuyer = (
    type: OfferNotificationType,
    extra: Pick<OfferNotificationData, 'pricePaise'> = {},
  ): OfferNotice => ({
    userId: payload.buyerId,
    content: { type, data: { ...base, role: 'buyer', ...extra } },
  });
  const toSeller = (
    type: OfferNotificationType,
    extra: Pick<OfferNotificationData, 'pricePaise' | 'minPaise' | 'maxPaise'> = {},
  ): OfferNotice => ({
    userId: payload.sellerId,
    content: { type, data: { ...base, role: 'seller', ...extra } },
  });
  const range = (): Pick<OfferNotificationData, 'minPaise' | 'maxPaise'> => {
    const offer = context.offer;
    if (offer?.kind !== 'buyer_range' || offer.minPaise === null || offer.maxPaise === null) {
      return {};
    }
    return { minPaise: offer.minPaise, maxPaise: offer.maxPaise };
  };

  switch (eventType) {
    case OfferOutboxEvent.NegotiationStarted:
      return payload.status === 'awaiting_seller' ? [toSeller('offer.received', range())] : [];

    case OfferOutboxEvent.OfferCountered:
      if (actor === 'seller') {
        const price = context.offer?.kind === 'seller_counter' ? context.offer.pricePaise : null;
        return [toBuyer('offer.countered', price === null ? {} : { pricePaise: price })];
      }
      return actor === 'buyer' ? [toSeller('offer.countered', range())] : [];

    case OfferOutboxEvent.OfferAccepted: {
      const price = payload.agreedPricePaise ?? context.offer?.acceptedPricePaise ?? null;
      const extra = price === null ? {} : { pricePaise: price };
      if (actor === 'seller') return [toBuyer('offer.accepted', extra)];
      return actor === 'buyer' ? [toSeller('offer.accepted', extra)] : [];
    }

    case OfferOutboxEvent.NegotiationClosed:
      if (payload.status === 'withdrawn') return [toSeller('offer.withdrawn')];
      if (payload.status === 'expired') {
        return [toBuyer('offer.expired'), toSeller('offer.expired')];
      }
      if (payload.status === 'declined' && actor === 'seller') {
        return payload.declineReason === undefined || payload.declineReason === 'by_seller'
          ? [toBuyer('offer.declined')]
          : [];
      }
      return [];

    case OfferOutboxEvent.ReservationEnded: {
      const status = payload.reservationStatus ?? context.reservation?.status;
      if (status === undefined || status === 'completed' || status === 'active') return [];
      const cancelledBy = context.reservation?.cancelledBy ?? (actor === 'system' ? null : actor);
      const notices: OfferNotice[] = [];
      if (!(status === 'cancelled' && cancelledBy === 'buyer')) {
        notices.push(toBuyer('offer.reservation_ended'));
      }
      if (context.listingStatus === 'active') {
        for (const backup of backups) {
          if (backup.buyerId === payload.buyerId) continue;
          notices.push({
            userId: backup.buyerId,
            content: {
              type: 'offer.listing_available',
              data: {
                listingId: payload.listingId,
                listingTitle: context.listingTitle,
                conversationId: backup.conversationId,
              },
            },
          });
        }
      }
      return notices;
    }
  }
}

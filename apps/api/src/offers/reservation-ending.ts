import {
  and,
  enqueueOfferEvent,
  eq,
  negotiations,
  OfferOutboxEvent,
  type Reservation,
  type ReservationCanceller,
  reservations,
  sql,
  type Tx,
} from '@bholtav/db';

/** How a listing change ends its active reservation. */
export type ListingReservationEnd =
  | { readonly status: 'completed' }
  | { readonly status: 'cancelled'; readonly cancelledBy: ReservationCanceller };

/**
 * Ends the listing's active reservation inside a listing change of the listings service (Step 15):
 * `completed` when the seller marks the reserved listing sold, `cancelled` by the seller when the
 * listing is archived with the seller's account, `cancelled` by `moderation` when a moderator
 * removes the listing (Step 19). The caller has locked the listing
 * (`SELECT … FOR UPDATE`) first, so the lock order listing → reservation of the offers service is
 * kept. Records `offer.reservation_ended` (offer reservations only: a "Buy now" reservation has no
 * negotiation). Returns the ended reservation, or undefined when the
 * listing had none.
 *
 * The other buyers' open negotiations are closed by the worker on the listing event
 * (`listing.sold` / `listing.archived`), which also updates their offer cards.
 */
export async function endListingReservation(
  tx: Tx,
  listingId: string,
  end: ListingReservationEnd,
): Promise<Reservation | undefined> {
  const [active] = await tx
    .select()
    .from(reservations)
    .where(and(eq(reservations.listingId, listingId), eq(reservations.status, 'active')))
    .for('update');
  if (active === undefined) return undefined;
  const [ended] = await tx
    .update(reservations)
    .set({
      status: end.status,
      cancelledBy: end.status === 'cancelled' ? end.cancelledBy : null,
      endedAt: sql`clock_timestamp()`,
    })
    .where(eq(reservations.id, active.id))
    .returning();
  if (ended === undefined) throw new Error('reservation vanished');
  // A "Buy now" reservation (Step 17) has no negotiation: its order events tell the members.
  if (active.negotiationId === null) return ended;
  const [negotiation] = await tx
    .select({
      id: negotiations.id,
      buyerId: negotiations.buyerId,
      sellerId: negotiations.sellerId,
      status: negotiations.status,
    })
    .from(negotiations)
    .where(eq(negotiations.id, active.negotiationId));
  if (negotiation === undefined) throw new Error('reservation without negotiation');
  await enqueueOfferEvent(tx, OfferOutboxEvent.ReservationEnded, {
    negotiationId: negotiation.id,
    listingId,
    buyerId: negotiation.buyerId,
    sellerId: negotiation.sellerId,
    status: negotiation.status,
    // A moderator's removal (Step 19) is a system action for the members.
    by:
      end.status !== 'cancelled'
        ? 'seller'
        : end.cancelledBy === 'moderation'
          ? 'system'
          : end.cancelledBy,
    reservationId: ended.id,
    reservationStatus: ended.status,
  });
  return ended;
}

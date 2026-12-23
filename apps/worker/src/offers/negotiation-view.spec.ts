import { randomUUID } from 'node:crypto';
import { negotiationSchema } from '@bholtav/validation';
import {
  negotiationRow,
  NOW,
  offerRow,
  reservationRow,
  SETTINGS,
} from '../../test/support/offer-fixtures.js';
import { negotiationView, type NegotiationViewInput } from './negotiation-view.js';

const HOUR = 3_600_000;

function input(values: Partial<NegotiationViewInput> = {}): NegotiationViewInput {
  const negotiation = values.negotiation ?? negotiationRow();
  return {
    negotiation,
    offers: [offerRow(negotiation)],
    reservation: null,
    listingStatus: 'active',
    reservedBuyerId: null,
    settings: SETTINGS,
    now: NOW,
    ...values,
  };
}

describe('negotiationView', () => {
  it('builds a valid Negotiation for each member with their own actions', () => {
    const data = input();
    const seller = negotiationView(data, 'seller');
    const buyer = negotiationView(data, 'buyer');
    expect(negotiationSchema.safeParse(seller).success).toBe(true);
    expect(negotiationSchema.safeParse(buyer).success).toBe(true);
    expect(seller).toMatchObject({
      role: 'seller',
      status: 'awaiting_seller',
      proposals: 1,
      maxProposals: 3,
      isBackup: false,
      closedReason: null,
      declinedAutomatically: false,
      reservation: null,
    });
    expect(seller.allowedActions).toEqual(['accept', 'counter', 'decline']);
    expect(buyer.allowedActions).toEqual(['withdraw']);
    expect(seller.offers).toEqual([
      expect.objectContaining({ kind: 'buyer_range', minPaise: 900_000, maxPaise: 1_200_000 }),
    ]);
  });

  it('never tells the buyer that a decline was automatic (hidden minimum)', () => {
    const negotiation = negotiationRow({
      status: 'declined',
      declineReason: 'below_minimum',
      expiresAt: null,
      closedAt: NOW,
    });
    const data = input({ negotiation, offers: [offerRow(negotiation, { status: 'declined' })] });
    const buyer = negotiationView(data, 'buyer');
    const seller = negotiationView(data, 'seller');
    expect(buyer).toMatchObject({ closedReason: 'declined', declinedAutomatically: false });
    expect(seller).toMatchObject({ closedReason: 'declined', declinedAutomatically: true });
    // The buyer's view is the same as for a manual decline.
    const manual = negotiationView(
      input({ negotiation: { ...negotiation, declineReason: 'by_seller' }, offers: data.offers }),
      'buyer',
    );
    expect(buyer).toEqual(manual);
    expect(JSON.stringify(buyer)).not.toMatch(/below_minimum|minPrice|hidden/i);
    expect(buyer.allowedActions).toEqual([]);
  });

  it('marks backup offers while the listing is reserved for another buyer; no accept', () => {
    const data = input({ listingStatus: 'reserved', reservedBuyerId: randomUUID() });
    const seller = negotiationView(data, 'seller');
    expect(seller.isBackup).toBe(true);
    expect(seller.allowedActions).toEqual(['counter', 'decline']);
  });

  it('offers no member action once the deadline has passed', () => {
    const negotiation = negotiationRow({ expiresAt: new Date(NOW.getTime() - HOUR) });
    const seller = negotiationView(input({ negotiation }), 'seller');
    expect(seller.allowedActions).toEqual([]);
  });

  it('shows the reservation of an accepted negotiation and its end', () => {
    const negotiation = negotiationRow({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      expiresAt: null,
      closedAt: NOW,
    });
    const reservation = reservationRow(negotiation, { status: 'expired', endedAt: NOW });
    const view = negotiationView(
      input({ negotiation, reservation, listingStatus: 'active' }),
      'buyer',
    );
    expect(view).toMatchObject({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      isBackup: false,
      allowedActions: [],
      reservation: { id: reservation.id, status: 'expired', endedAt: NOW.toISOString() },
    });
  });
});

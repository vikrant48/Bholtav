import { randomUUID } from 'node:crypto';
import { ListingOutboxEvent, type Negotiation, type Reservation, type Tx } from '@bholtav/db';
import type { ListingStatus } from '@bholtav/shared-types';
import {
  negotiationRow,
  NOW,
  reservationRow,
  SETTINGS,
} from '../../test/support/offer-fixtures.js';
import type { Env } from '../config/env.js';
import type { OrderLifecycleService } from '../orders/order-lifecycle.service.js';
import type { MarketplaceSettingsService } from './marketplace-settings.service.js';
import type { OfferNotifier } from './offer-notifier.service.js';
import { OfferListingEventsService } from './offer-listing-events.service.js';
import type { OffersRepository } from './offers.repository.js';

const LISTING_ID = randomUUID();
const SELLER_ID = randomUUID();

interface OutboxInsert {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

function setup(state: {
  status: ListingStatus | null;
  open: Negotiation[][];
  reservation?: Reservation;
  reservationNegotiation?: Negotiation;
  batchSize?: number;
}) {
  const events: OutboxInsert[] = [];
  const order: string[] = [];
  const tx = {
    insert: () => ({
      values: (values: OutboxInsert) => {
        events.push(values);
        return { returning: () => Promise.resolve([{ id: randomUUID() }]) };
      },
    }),
  } as unknown as Tx;
  let reservation = state.reservation;
  const repository = {
    primary: { transaction: <T>(work: (t: Tx) => Promise<T>) => work(tx) },
    now: vi.fn(() => Promise.resolve(NOW)),
    lockListing: vi.fn(() => {
      order.push('listing');
      return Promise.resolve(
        state.status === null
          ? undefined
          : { id: LISTING_ID, sellerId: SELLER_ID, status: state.status },
      );
    }),
    lockOpenNegotiationsOfListing: vi.fn(() => {
      order.push('negotiations');
      return Promise.resolve(state.open.shift() ?? []);
    }),
    lockActiveReservation: vi.fn(() => {
      order.push('reservation');
      const current = reservation;
      reservation = undefined;
      return Promise.resolve(current);
    }),
    negotiation: vi.fn(() => Promise.resolve(state.reservationNegotiation)),
    closeNegotiation: vi.fn(
      (
        _tx: Tx,
        negotiation: Negotiation,
        close: { status: Negotiation['status']; declineReason: Negotiation['declineReason'] },
      ) =>
        Promise.resolve({
          ...negotiation,
          status: close.status,
          declineReason: close.declineReason,
          expiresAt: null,
          closedAt: NOW,
        }),
    ),
    endReservation: vi.fn(
      (
        _tx: Tx,
        id: string,
        status: Reservation['status'],
        cancelledBy: Reservation['cancelledBy'],
      ) => Promise.resolve({ ...state.reservation, id, status, cancelledBy }),
    ),
  };
  const notifier = {
    updates: vi.fn((_tx: Tx, rows: Negotiation[]) =>
      Promise.resolve(rows.map((row) => ({ userId: row.buyerId, event: {} }))),
    ),
    send: vi.fn(),
  };
  const service = new OfferListingEventsService(
    repository as unknown as OffersRepository,
    { get: () => Promise.resolve(SETTINGS) } as unknown as MarketplaceSettingsService,
    notifier as unknown as OfferNotifier,
    {
      cancelOpenOrderOfReservation: () => Promise.resolve(null),
    } as unknown as OrderLifecycleService,
    { OFFER_EXPIRY_BATCH_SIZE: state.batchSize ?? 10 } as Env,
  );
  return { service, repository, notifier, events, order };
}

function open(values: Partial<Negotiation> = {}): Negotiation {
  return negotiationRow({ listingId: LISTING_ID, sellerId: SELLER_ID, ...values });
}

describe('OfferListingEventsService', () => {
  it('declines every open negotiation of a sold listing and completes its reservation', async () => {
    const winner = open({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      expiresAt: null,
      closedAt: NOW,
    });
    const backups = [open(), open({ status: 'awaiting_buyer' })];
    const { service, repository, notifier, events, order } = setup({
      status: 'sold',
      open: [backups],
      reservation: reservationRow(winner),
      reservationNegotiation: winner,
    });

    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, LISTING_ID)).resolves.toEqual({
      closed: 2,
      reservationEnded: true,
      stale: false,
    });

    // Lock order of the API: listing → negotiations → reservation.
    expect(order).toEqual(['listing', 'negotiations', 'reservation']);
    for (const call of repository.closeNegotiation.mock.calls) {
      expect(call[2]).toEqual({
        status: 'declined',
        declineReason: 'listing_sold',
        offerStatus: 'declined',
      });
    }
    expect(repository.endReservation.mock.calls[0]?.slice(2, 4)).toEqual(['completed', null]);
    expect(events.map((event) => event.eventType)).toEqual([
      'offer.negotiation_closed',
      'offer.negotiation_closed',
      'offer.reservation_ended',
    ]);
    expect(events[0]?.payload).toMatchObject({ declineReason: 'listing_sold', by: 'system' });
    // Cards of the declined backups and of the winner (reservation completed) update.
    const changed = (notifier.updates.mock.calls[0]?.[1] ?? []).map((row) => row.id);
    expect(changed).toEqual([backups[0]?.id, backups[1]?.id, winner.id]);
    expect(notifier.send).toHaveBeenCalledTimes(1);
  });

  it('closes negotiations of a deleted or expired listing as unavailable', async () => {
    for (const [eventType, status] of [
      [ListingOutboxEvent.Archived, 'archived'],
      [ListingOutboxEvent.Expired, 'expired'],
    ] as const) {
      const winner = open({
        status: 'accepted',
        agreedPricePaise: 1_100_000,
        expiresAt: null,
        closedAt: NOW,
      });
      const { service, repository } = setup({
        status,
        open: [[open()]],
        ...(status === 'archived'
          ? { reservation: reservationRow(winner), reservationNegotiation: winner }
          : {}),
      });
      await service.handleListingEvent(eventType, LISTING_ID);
      expect(repository.closeNegotiation.mock.calls[0]?.[2]).toMatchObject({
        declineReason: 'listing_unavailable',
      });
      if (status === 'archived') {
        expect(repository.endReservation.mock.calls[0]?.slice(2, 4)).toEqual([
          'cancelled',
          'seller',
        ]);
      }
    }
  });

  it('does nothing for a listing that takes offers again (late event) or is gone', async () => {
    for (const status of ['active', 'reserved', null] as const) {
      const { service, repository, notifier } = setup({ status, open: [[open()]] });
      await expect(
        service.handleListingEvent(ListingOutboxEvent.Expired, LISTING_ID),
      ).resolves.toEqual({ closed: 0, reservationEnded: false, stale: true });
      expect(repository.lockOpenNegotiationsOfListing).not.toHaveBeenCalled();
      expect(repository.closeNegotiation).not.toHaveBeenCalled();
      expect(notifier.updates).not.toHaveBeenCalled();
    }
  });

  it('is a no-op when everything was already closed (API transaction or a retried job)', async () => {
    const { service, repository, events } = setup({ status: 'sold', open: [[]] });
    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, LISTING_ID)).resolves.toEqual({
      closed: 0,
      reservationEnded: false,
      stale: false,
    });
    expect(repository.closeNegotiation).not.toHaveBeenCalled();
    expect(repository.endReservation).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  it('works through listings with more open negotiations than one batch', async () => {
    const first = [open(), open()];
    const second = [open()];
    const { service, repository } = setup({ status: 'sold', open: [first, second], batchSize: 2 });
    await expect(service.handleListingEvent(ListingOutboxEvent.Sold, LISTING_ID)).resolves.toEqual({
      closed: 3,
      reservationEnded: false,
      stale: false,
    });
    expect(repository.lockOpenNegotiationsOfListing).toHaveBeenCalledTimes(2);
  });

  it('refuses listing events that do not end bargaining', async () => {
    const { service } = setup({ status: 'active', open: [] });
    await expect(
      service.handleListingEvent(ListingOutboxEvent.Renewed, LISTING_ID),
    ).rejects.toThrow(/does not close negotiations/);
  });
});

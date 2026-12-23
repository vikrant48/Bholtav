import { randomUUID } from 'node:crypto';
import type { Negotiation, Reservation, Tx } from '@bholtav/db';
import type { ChatSystemCode } from '@bholtav/validation';
import {
  negotiationRow,
  NOW,
  reservationRow,
  SETTINGS,
} from '../../test/support/offer-fixtures.js';
import type { Env } from '../config/env.js';
import type { ListingCache } from '../listings/listing-cache.js';
import type { OrderLifecycleService } from '../orders/order-lifecycle.service.js';
import type { MarketplaceSettingsService } from './marketplace-settings.service.js';
import type { OfferNotifier } from './offer-notifier.service.js';
import { OfferExpiryService } from './offer-expiry.service.js';
import type { DueRow, LockedListing, OffersRepository } from './offers.repository.js';

const HOUR = 3_600_000;

interface OutboxInsert {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

function setup(state: {
  listing?: LockedListing | undefined;
  negotiation?: Negotiation | undefined;
  reservation?: Reservation | undefined;
  reservationNegotiation?: Negotiation | undefined;
  backups?: Negotiation[];
  relisted?: boolean;
  due?: DueRow[][];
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
  const repository = {
    primary: {
      transaction: async <T>(work: (t: Tx) => Promise<T>): Promise<T> => {
        const result = await work(tx);
        order.push('commit');
        return result;
      },
    },
    now: vi.fn(() => Promise.resolve(NOW)),
    lockListing: vi.fn(() => {
      order.push('lock listing');
      return Promise.resolve(state.listing);
    }),
    lockNegotiation: vi.fn(() => {
      order.push('lock negotiation');
      return Promise.resolve(state.negotiation);
    }),
    lockReservation: vi.fn(() => {
      order.push('lock reservation');
      return Promise.resolve(state.reservation);
    }),
    negotiation: vi.fn(() => Promise.resolve(state.reservationNegotiation)),
    closeNegotiation: vi.fn(
      (_tx: Tx, negotiation: Negotiation, close: { status: Negotiation['status'] }) =>
        Promise.resolve({ ...negotiation, ...close, expiresAt: null, closedAt: NOW }),
    ),
    endReservation: vi.fn((_tx: Tx, id: string, status: Reservation['status']) =>
      Promise.resolve({ ...state.reservation, id, status }),
    ),
    releaseListing: vi.fn(() => Promise.resolve(state.relisted ?? false)),
    openNegotiationsOfListing: vi.fn(() => Promise.resolve(state.backups ?? [])),
    dueNegotiations: vi.fn(() => Promise.resolve(state.due?.shift() ?? [])),
    dueReservations: vi.fn(() => Promise.resolve(state.due?.shift() ?? [])),
  };
  const notices: { conversationId: string; code: ChatSystemCode }[] = [];
  const notifier = {
    systemMessage: vi.fn((_tx: Tx, negotiation: Negotiation, code: ChatSystemCode) => {
      notices.push({ conversationId: negotiation.conversationId, code });
      return Promise.resolve({ userIds: [], event: {} });
    }),
    updates: vi.fn((_tx: Tx, rows: Negotiation[]) =>
      Promise.resolve(rows.map((row) => ({ userId: row.buyerId, event: {} }))),
    ),
    send: vi.fn(() => {
      order.push('send');
    }),
  };
  const cache = { invalidate: vi.fn(() => Promise.resolve()) };
  const service = new OfferExpiryService(
    repository as unknown as OffersRepository,
    { get: () => Promise.resolve(SETTINGS) } as unknown as MarketplaceSettingsService,
    notifier as unknown as OfferNotifier,
    cache as unknown as ListingCache,
    // No orders in these specs (Step 17 order paths: test/orders.e2e-spec.ts).
    {
      reservationExpiring: () => Promise.resolve({ kind: 'no_order' }),
    } as unknown as OrderLifecycleService,
    { OFFER_EXPIRY_BATCH_SIZE: state.batchSize ?? 10 } as Env,
  );
  return { service, repository, notifier, cache, events, notices, order };
}

function due(row: { id: string; listingId: string }): DueRow {
  return { id: row.id, listingId: row.listingId, expiresAt: new Date(NOW.getTime() - HOUR) };
}

function listingOf(negotiation: Negotiation, status: LockedListing['status']): LockedListing {
  return { id: negotiation.listingId, sellerId: negotiation.sellerId, status };
}

describe('OfferExpiryService.expireNegotiation', () => {
  it('expires a negotiation past its deadline, posts the notice and broadcasts after the commit', async () => {
    const negotiation = negotiationRow({ expiresAt: new Date(NOW.getTime() - 1) });
    const { service, repository, events, notices, order, notifier } = setup({
      listing: listingOf(negotiation, 'active'),
      negotiation,
    });

    await expect(service.expireNegotiation(due(negotiation))).resolves.toBe('expired');

    // Lock order of the API: listing, then negotiation; both skip rows a member is acting on.
    expect(order).toEqual(['lock listing', 'lock negotiation', 'commit', 'send']);
    expect(repository.lockListing.mock.calls[0]).toEqual([
      expect.anything(),
      negotiation.listingId,
      { skipLocked: true },
    ]);
    expect(repository.closeNegotiation.mock.calls[0]?.[2]).toEqual({
      status: 'expired',
      declineReason: null,
      offerStatus: 'expired',
    });
    expect(notices).toEqual([
      { conversationId: negotiation.conversationId, code: 'offer.expired' },
    ]);
    expect(events.map((event) => event.eventType)).toEqual(['offer.negotiation_closed']);
    expect(events[0]?.payload).toMatchObject({ negotiationId: negotiation.id, status: 'expired' });
    expect(notifier.send).toHaveBeenCalledTimes(1);
  });

  it('leaves a negotiation whose deadline moved (answered meanwhile) alone', async () => {
    const negotiation = negotiationRow({
      status: 'awaiting_buyer',
      expiresAt: new Date(NOW.getTime() + 23 * HOUR),
    });
    const { service, repository, notifier, events } = setup({
      listing: listingOf(negotiation, 'active'),
      negotiation,
    });
    await expect(service.expireNegotiation(due(negotiation))).resolves.toBe('skipped');
    expect(repository.closeNegotiation).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(notifier.send).not.toHaveBeenCalled();
  });

  it('leaves a negotiation closed meanwhile (accepted racing the sweep) alone', async () => {
    const negotiation = negotiationRow({
      status: 'accepted',
      agreedPricePaise: 1_000_000,
      expiresAt: null,
      closedAt: NOW,
    });
    const { service, repository } = setup({
      listing: listingOf(negotiation, 'reserved'),
      negotiation,
    });
    await expect(service.expireNegotiation(due(negotiation))).resolves.toBe('skipped');
    expect(repository.closeNegotiation).not.toHaveBeenCalled();
  });

  it('skips a busy listing or negotiation (SKIP LOCKED) for the next run', async () => {
    const negotiation = negotiationRow({ expiresAt: new Date(NOW.getTime() - 1) });
    const busyListing = setup({ listing: undefined, negotiation });
    await expect(busyListing.service.expireNegotiation(due(negotiation))).resolves.toBe('skipped');
    expect(busyListing.repository.lockNegotiation).not.toHaveBeenCalled();

    const busyNegotiation = setup({
      listing: listingOf(negotiation, 'active'),
      negotiation: undefined,
    });
    await expect(busyNegotiation.service.expireNegotiation(due(negotiation))).resolves.toBe(
      'skipped',
    );
    expect(busyNegotiation.repository.closeNegotiation).not.toHaveBeenCalled();
  });
});

describe('OfferExpiryService.expireReservation', () => {
  function accepted(): Negotiation {
    return negotiationRow({
      status: 'accepted',
      agreedPricePaise: 1_100_000,
      expiresAt: null,
      closedAt: new Date(NOW.getTime() - 25 * HOUR),
    });
  }

  it('returns the listing to active, tells the reserved buyer and every backup buyer', async () => {
    const negotiation = accepted();
    const reservation = reservationRow(negotiation);
    const backups = [
      negotiationRow({ listingId: negotiation.listingId, sellerId: negotiation.sellerId }),
      negotiationRow({
        listingId: negotiation.listingId,
        sellerId: negotiation.sellerId,
        status: 'awaiting_buyer',
      }),
    ];
    const { service, repository, events, notices, cache, notifier, order } = setup({
      listing: listingOf(negotiation, 'reserved'),
      reservation,
      reservationNegotiation: negotiation,
      relisted: true,
      backups,
    });

    await expect(
      service.expireReservation({
        id: reservation.id,
        listingId: negotiation.listingId,
        expiresAt: reservation.expiresAt,
      }),
    ).resolves.toBe('expired');

    expect(order.slice(0, 2)).toEqual(['lock listing', 'lock reservation']);
    expect(repository.endReservation.mock.calls[0]?.slice(1, 4)).toEqual([
      reservation.id,
      'expired',
      null,
    ]);
    expect(notices).toEqual([
      { conversationId: negotiation.conversationId, code: 'offer.reservation_expired' },
      { conversationId: backups[0]?.conversationId, code: 'offer.listing_available' },
      { conversationId: backups[1]?.conversationId, code: 'offer.listing_available' },
    ]);
    expect(events.map((event) => event.eventType)).toEqual([
      'listing.updated',
      'offer.reservation_ended',
    ]);
    expect(events[0]?.payload).toMatchObject({ status: 'active', previousStatus: 'reserved' });
    expect(events[1]?.payload).toMatchObject({
      reservationId: reservation.id,
      reservationStatus: 'expired',
    });
    // The reserved buyer's card and every backup card update.
    expect(notifier.updates.mock.calls[0]?.[1]).toEqual([negotiation, ...backups]);
    expect(cache.invalidate).toHaveBeenCalledWith([negotiation.listingId]);
  });

  it('ends the reservation without relisting a listing that is no longer reserved', async () => {
    const negotiation = accepted();
    const reservation = reservationRow(negotiation);
    const { service, repository, notices, events, cache } = setup({
      listing: listingOf(negotiation, 'archived'),
      reservation,
      reservationNegotiation: negotiation,
      relisted: false,
    });
    await expect(
      service.expireReservation({
        id: reservation.id,
        listingId: negotiation.listingId,
        expiresAt: reservation.expiresAt,
      }),
    ).resolves.toBe('expired');
    expect(repository.openNegotiationsOfListing).not.toHaveBeenCalled();
    expect(notices.map((notice) => notice.code)).toEqual(['offer.reservation_expired']);
    expect(events.map((event) => event.eventType)).toEqual(['offer.reservation_ended']);
    expect(cache.invalidate).not.toHaveBeenCalled();
  });

  it('does nothing for a reservation that ended or was extended meanwhile', async () => {
    const negotiation = accepted();
    for (const reservation of [
      reservationRow(negotiation, { status: 'cancelled', cancelledBy: 'buyer', endedAt: NOW }),
      reservationRow(negotiation, { expiresAt: new Date(NOW.getTime() + HOUR) }),
    ]) {
      const { service, repository, notifier } = setup({
        listing: listingOf(negotiation, 'reserved'),
        reservation,
        reservationNegotiation: negotiation,
      });
      await expect(
        service.expireReservation({
          id: reservation.id,
          listingId: negotiation.listingId,
          expiresAt: reservation.expiresAt,
        }),
      ).resolves.toBe('skipped');
      expect(repository.endReservation).not.toHaveBeenCalled();
      expect(repository.releaseListing).not.toHaveBeenCalled();
      expect(notifier.send).not.toHaveBeenCalled();
    }
  });
});

describe('OfferExpiryService sweeps', () => {
  it('walks every batch and keeps going after a failing row', async () => {
    const rows = [negotiationRow(), negotiationRow(), negotiationRow()].map(due);
    const { service, repository } = setup({ due: [rows.slice(0, 2), rows.slice(2)], batchSize: 2 });
    const handled: string[] = [];
    vi.spyOn(service, 'expireNegotiation').mockImplementation((row: DueRow) => {
      handled.push(row.id);
      if (row.id === rows[0]?.id) return Promise.reject(new Error('boom'));
      return Promise.resolve(row.id === rows[1]?.id ? 'expired' : 'skipped');
    });

    await expect(service.expireOffers()).resolves.toEqual({ expired: 1, skipped: 2 });
    expect(handled).toEqual(rows.map((row) => row.id));
    // Keyset paging: the second batch starts after the last row of the first.
    expect(repository.dueNegotiations.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      null,
      rows[1],
    ]);
  });
});

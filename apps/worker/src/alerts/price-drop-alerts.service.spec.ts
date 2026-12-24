import type { Env } from '../config/env.js';
import type { NotificationDispatcher } from '../notifications/notification-dispatcher.service.js';
import type {
  AlertsRepository,
  PriceDropCandidate,
  PriceDropListing,
} from './alerts.repository.js';
import { PriceDropAlertsService } from './price-drop-alerts.service.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';

const LISTING_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f72';
const env = { PRICE_DROP_ALERT_BATCH_SIZE: 2 } as Env;
const settings = {
  timings: () =>
    Promise.resolve({
      listingActiveDays: 30,
      savedSearchAlertWindowMinutes: 60,
      priceDropAlertMinIntervalHours: 24,
    }),
} as unknown as MarketplaceSettingsService;
const dropped = { previousPricePaise: 1_500_000, pricePaise: 1_200_000 };

function listing(overrides: Partial<PriceDropListing> = {}): PriceDropListing {
  return {
    id: LISTING_ID,
    sellerId: 'seller',
    title: 'Wooden sofa',
    status: 'active',
    pricePaise: 1_200_000,
    ...overrides,
  };
}

function fakeRepository(
  found: PriceDropListing | undefined,
  batches: readonly PriceDropCandidate[][] = [],
) {
  const tx = { tx: true };
  let call = 0;
  const repository = {
    primary: { transaction: vi.fn(<T>(work: (t: unknown) => Promise<T>) => work(tx)) },
    findListing: vi.fn().mockResolvedValue(found),
    lockPriceDropBatch: vi.fn(() => Promise.resolve(batches[call++] ?? [])),
    insertNotifications: vi.fn().mockResolvedValue([]),
    markPriceAlerted: vi.fn().mockResolvedValue(undefined),
  };
  return {
    repository,
    tx,
    service: new PriceDropAlertsService(
      env,
      repository as unknown as AlertsRepository,
      { notifySaved: vi.fn().mockResolvedValue(undefined) } as unknown as NotificationDispatcher,
      settings,
    ),
  };
}

describe('PriceDropAlertsService', () => {
  it('does nothing when the price did not go down', async () => {
    const { repository, service } = fakeRepository(listing());
    expect(
      await service.handle(LISTING_ID, { previousPricePaise: 1_000_000, pricePaise: 1_200_000 }),
    ).toEqual({ skipped: true, reason: 'price did not go down' });
    expect(await service.handle(LISTING_ID, { fields: ['title'] })).toMatchObject({
      skipped: true,
    });
    expect(repository.findListing).not.toHaveBeenCalled();
  });

  it('skips listings that are gone or can no longer be bought', async () => {
    expect(await fakeRepository(undefined).service.handle(LISTING_ID, dropped)).toEqual({
      skipped: true,
      reason: 'listing gone',
    });
    const sold = fakeRepository(listing({ status: 'sold' }));
    expect(await sold.service.handle(LISTING_ID, dropped)).toEqual({
      skipped: true,
      reason: 'listing sold',
    });
    expect(sold.repository.lockPriceDropBatch).not.toHaveBeenCalled();
  });

  it('alerts the due favourites batch by batch with the current price', async () => {
    const { repository, tx, service } = fakeRepository(listing({ status: 'reserved' }), [
      [
        { userId: 'u1', previousPricePaise: 1_500_000, due: true },
        { userId: 'u2', previousPricePaise: 1_100_000, due: false },
      ],
      [{ userId: 'u3', previousPricePaise: 1_400_000, due: true }],
    ]);

    expect(await service.handle(LISTING_ID, dropped)).toEqual({
      skipped: false,
      checked: 3,
      alerted: 2,
    });

    expect(repository.lockPriceDropBatch).toHaveBeenNthCalledWith(1, tx, {
      listingId: LISTING_ID,
      sellerId: 'seller',
      pricePaise: 1_200_000,
      afterUserId: null,
      limit: 2,
      minIntervalHours: 24,
    });
    expect(repository.lockPriceDropBatch).toHaveBeenNthCalledWith(
      2,
      tx,
      expect.objectContaining({ afterUserId: 'u2' }),
    );
    expect(repository.insertNotifications).toHaveBeenNthCalledWith(1, tx, [
      {
        userId: 'u1',
        type: 'favorite.price_drop',
        data: {
          listingId: LISTING_ID,
          listingTitle: 'Wooden sofa',
          previousPricePaise: 1_500_000,
          pricePaise: 1_200_000,
        },
      },
    ]);
    expect(repository.markPriceAlerted).toHaveBeenNthCalledWith(
      1,
      tx,
      LISTING_ID,
      ['u1'],
      1_200_000,
    );
    expect(repository.markPriceAlerted).toHaveBeenNthCalledWith(
      2,
      tx,
      LISTING_ID,
      ['u3'],
      1_200_000,
    );
  });

  it('stops after a short batch', async () => {
    const { repository, service } = fakeRepository(listing(), [[]]);
    expect(await service.handle(LISTING_ID, dropped)).toEqual({
      skipped: false,
      checked: 0,
      alerted: 0,
    });
    expect(repository.lockPriceDropBatch).toHaveBeenCalledTimes(1);
    expect(repository.insertNotifications).toHaveBeenCalledWith(expect.anything(), []);
  });
});

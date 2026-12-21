import type * as SavedListingViewModule from '../listings/saved-listing.view.js';
import { NotFoundException } from '@nestjs/common';
import type { Tx } from '@bholtav/db';
import { ListingErrorCode } from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import type { Env } from '../config/env.js';
import type { SavedListingRecord } from '../listings/saved-listing.view.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { RecentlyViewedRepository } from './recently-viewed.repository.js';
import { RecentlyViewedService } from './recently-viewed.service.js';

vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));
vi.mock('../listings/saved-listing.view.js', async (importOriginal) => ({
  ...(await importOriginal<typeof SavedListingViewModule>()),
  coverPhotosOf: vi.fn().mockResolvedValue(new Map()),
}));

const USER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const tx = {} as unknown as Tx;

const listingRecord: SavedListingRecord = {
  id: LISTING,
  sellerId: SELLER,
  status: 'sold',
  title: 'Teak dining table',
  pricePaise: 1_200_000,
  openToOffers: false,
  condition: 'good',
  locality: 'Andheri',
  publishedAt: new Date('2026-12-01T10:00:00.000Z'),
  sellerStatus: 'active',
};

function setup(
  found: Pick<SavedListingRecord, 'sellerId' | 'status' | 'sellerStatus'> | undefined,
) {
  const repository = {
    primary: { transaction: vi.fn((work: (t: Tx) => Promise<unknown>) => work(tx)) },
    replica: {},
    findListing: vi.fn().mockResolvedValue(found),
    record: vi.fn().mockResolvedValue(undefined),
    list: vi.fn().mockResolvedValue([]),
    clear: vi.fn().mockResolvedValue(undefined),
  };
  const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
  const service = new RecentlyViewedService(
    repository as unknown as RecentlyViewedRepository,
    limiter as unknown as RateLimiter,
    { MEDIA_PUBLIC_BASE_URL: 'https://cdn.example.test/media' } as Env,
  );
  return { service, repository, limiter };
}

beforeEach(() => {
  vi.mocked(lockActiveUser).mockResolvedValue(true);
});

describe('RecentlyViewedService.record', () => {
  it('records a view of a public listing', async () => {
    const { service, repository, limiter } = setup(listingRecord);
    await service.record(USER, LISTING);
    expect(limiter.consume).toHaveBeenCalled();
    expect(repository.record).toHaveBeenCalledWith(tx, USER, LISTING);
  });

  it('ignores the caller’s own listing', async () => {
    const { service, repository } = setup({ ...listingRecord, sellerId: USER });
    await service.record(USER, LISTING);
    expect(repository.record).not.toHaveBeenCalled();
  });

  it('answers 404 for missing or non-public listings', async () => {
    for (const found of [
      undefined,
      { ...listingRecord, status: 'archived' as const },
      { ...listingRecord, sellerStatus: 'suspended' as const },
    ]) {
      const { service, repository } = setup(found);
      await expect(service.record(USER, LISTING)).rejects.toEqual(
        new NotFoundException(ListingErrorCode.NotFound),
      );
      expect(repository.record).not.toHaveBeenCalled();
    }
  });
});

describe('RecentlyViewedService.list', () => {
  it('returns public listings only, without private fields', async () => {
    const { service, repository } = setup(undefined);
    const viewedAt = new Date('2026-12-20T10:00:00.000Z');
    repository.list.mockResolvedValue([
      { listing: listingRecord, viewedAt },
      { listing: { ...listingRecord, id: SELLER, status: 'removed' }, viewedAt },
    ]);
    const result = await service.list(USER);
    expect(result.items).toEqual([
      {
        listing: {
          id: LISTING,
          title: 'Teak dining table',
          status: 'sold',
          pricePaise: 1_200_000,
          openToOffers: false,
          condition: 'good',
          coverPhoto: null,
          locality: 'Andheri',
          publishedAt: '2026-12-01T10:00:00.000Z',
        },
        viewedAt: '2026-12-20T10:00:00.000Z',
      },
    ]);
  });
});

import { ConflictException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { Tx } from '@bholtav/db';
import { FavoriteErrorCode, ListingErrorCode, MAX_FAVORITES_PER_USER } from '@bholtav/validation';
import { lockActiveUser } from '../common/active-user.js';
import type { Env } from '../config/env.js';
import type { SavedListingRecord } from '../listings/saved-listing.view.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { FavoritesRepository, SavableListing } from './favorites.repository.js';
import { FavoritesService, toFavorite } from './favorites.service.js';

vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));

const USER = '0193f1a2-0000-7000-8000-000000000b01';
const SELLER = '0193f1a2-0000-7000-8000-0000000000aa';
const LISTING = '0193f1a2-0000-7000-8000-000000000001';
const BASE = 'https://cdn.example.test/media';
const tx = {} as unknown as Tx;

const listingRecord: SavedListingRecord = {
  id: LISTING,
  sellerId: SELLER,
  status: 'active',
  title: 'Teak dining table',
  pricePaise: 1_200_000,
  openToOffers: true,
  condition: 'good',
  locality: null,
  publishedAt: new Date('2026-12-01T10:00:00.000Z'),
  sellerStatus: 'active',
};

describe('toFavorite', () => {
  const row = {
    listing: listingRecord,
    createdAt: new Date('2026-12-10T08:00:00.000Z'),
    createdAtExact: '2026-12-10T08:00:00.000000Z',
    priceAtSavePaise: 1_500_000,
  };

  it('flags a price below the price at save', () => {
    expect(toFavorite(row, undefined, BASE)).toMatchObject({
      savedAt: '2026-12-10T08:00:00.000Z',
      priceAtSavePaise: 1_500_000,
      priceDropped: true,
    });
  });

  it('does not flag an equal or higher price, or an unavailable listing', () => {
    expect(toFavorite({ ...row, priceAtSavePaise: 1_200_000 }, undefined, BASE).priceDropped).toBe(
      false,
    );
    const archived = { ...row, listing: { ...listingRecord, status: 'archived' as const } };
    expect(toFavorite(archived, undefined, BASE)).toMatchObject({
      listing: { status: 'unavailable', pricePaise: null },
      priceDropped: false,
    });
  });
});

describe('FavoritesService.save', () => {
  const live: SavableListing = {
    sellerId: SELLER,
    status: 'active',
    pricePaise: 1_500_000,
    sellerStatus: 'active',
  };

  function setup(state: { exists?: boolean; listing?: SavableListing; count?: number } = {}) {
    const repository = {
      primary: { transaction: (run: (tx: Tx) => Promise<unknown>) => run(tx) },
      exists: vi.fn().mockResolvedValue(state.exists ?? false),
      findListing: vi.fn().mockResolvedValue('listing' in state ? state.listing : live),
      count: vi.fn().mockResolvedValue(state.count ?? 0),
      insert: vi.fn().mockResolvedValue(undefined),
    };
    const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
    const service = new FavoritesService(
      repository as unknown as FavoritesRepository,
      limiter as unknown as RateLimiter,
      { MEDIA_PUBLIC_BASE_URL: BASE } as Env,
    );
    return { service, repository, limiter };
  }

  beforeEach(() => {
    vi.mocked(lockActiveUser).mockResolvedValue(true);
  });

  it('saves a live listing with its current price, after the rate limit', async () => {
    const { service, repository, limiter } = setup();
    await service.save(USER, LISTING);
    expect(limiter.consume).toHaveBeenCalledWith('user:favorite-write', USER, expect.anything());
    expect(lockActiveUser).toHaveBeenCalledWith(tx, USER, 'no key update');
    expect(repository.insert).toHaveBeenCalledWith(tx, {
      userId: USER,
      listingId: LISTING,
      priceAtSavePaise: 1_500_000,
    });
  });

  it('is idempotent: an already saved listing is left as it is', async () => {
    const { service, repository } = setup({ exists: true });
    await service.save(USER, LISTING);
    expect(repository.findListing).not.toHaveBeenCalled();
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['sold', { ...live, status: 'sold' as const }],
    ['draft', { ...live, status: 'draft' as const }],
    ['of a suspended seller', { ...live, sellerStatus: 'suspended' as const }],
  ])('answers 404 for a %s listing', async (_name, listing) => {
    const { service, repository } = setup({ listing });
    await expect(service.save(USER, LISTING)).rejects.toEqual(
      new NotFoundException(ListingErrorCode.NotFound),
    );
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('accepts a reserved listing', async () => {
    const { service, repository } = setup({ listing: { ...live, status: 'reserved' } });
    await service.save(USER, LISTING);
    expect(repository.insert).toHaveBeenCalled();
  });

  it("refuses the caller's own listing", async () => {
    const { service } = setup({ listing: { ...live, sellerId: USER } });
    await expect(service.save(USER, LISTING)).rejects.toEqual(
      new ConflictException(FavoriteErrorCode.OwnListing),
    );
  });

  it('refuses more than the limit', async () => {
    const { service, repository } = setup({ count: MAX_FAVORITES_PER_USER });
    await expect(service.save(USER, LISTING)).rejects.toEqual(
      new ConflictException(FavoriteErrorCode.LimitReached),
    );
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('refuses an account that is no longer active', async () => {
    vi.mocked(lockActiveUser).mockResolvedValue(false);
    const { service } = setup();
    await expect(service.save(USER, LISTING)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('FavoritesService.list', () => {
  it('rejects a malformed cursor', async () => {
    const service = new FavoritesService(
      {} as unknown as FavoritesRepository,
      {} as unknown as RateLimiter,
      { MEDIA_PUBLIC_BASE_URL: BASE } as Env,
    );
    await expect(service.list(USER, { cursor: 'bad', limit: 20 })).rejects.toMatchObject({
      status: 400,
    });
  });
});

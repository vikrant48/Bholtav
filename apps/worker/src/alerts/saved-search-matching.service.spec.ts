import {
  buildSavedSearchPercolateBody,
  type ListingIndexSource,
  SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
  type SearchClient,
  toListingSearchDocument,
} from '@bholtav/search';
import type { Env } from '../config/env.js';
import type { SavedSearchesIndexGuard } from '../search/saved-search-indexing.processor.js';
import type { SearchRepository } from '../search/search.repository.js';
import type { AlertsRepository, DueSavedSearchAlert } from './alerts.repository.js';
import type { SavedSearchAlertScheduler } from './saved-search-alert-scheduler.js';
import { SavedSearchMatchingService } from './saved-search-matching.service.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';

const env = { OPENSEARCH_INDEX_PREFIX: 'bholtav' } as Env;
const settings = {
  timings: () =>
    Promise.resolve({
      listingActiveDays: 30,
      savedSearchAlertWindowMinutes: 60,
      priceDropAlertMinIntervalHours: 24,
    }),
} as unknown as MarketplaceSettingsService;

function source(overrides: Partial<ListingIndexSource> = {}): ListingIndexSource {
  return {
    id: 'l1',
    sellerId: 'seller',
    status: 'active',
    sellerStatus: 'active',
    sellerMemberSince: new Date('2026-01-01T00:00:00Z'),
    sellerTrustScore: null,
    sellerVerified: false,
    categoryId: 'c1',
    categoryParentId: null,
    categoryFields: [],
    title: 'Wooden sofa',
    description: 'Good sofa',
    condition: 'good',
    purchaseYear: null,
    details: {},
    pricePaise: 500_000,
    openToOffers: true,
    approxLocation: { lat: 19.14, lng: 72.83 },
    locality: null,
    coverPhoto: null,
    photoCount: 3,
    hasVideo: true,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    publishedAt: new Date('2026-12-02T00:00:00Z'),
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    updatedAt: new Date('2026-12-02T00:00:00.123Z'),
    ...overrides,
  };
}

function hits(ids: readonly string[], userId = 'u1') {
  return {
    body: { hits: { hits: ids.map((id) => ({ _source: { savedSearchId: id, userId } })) } },
  };
}

function setup(
  found: ListingIndexSource | undefined,
  pages: ReturnType<typeof hits>[],
  due: DueSavedSearchAlert[][] = [],
) {
  let page = 0;
  let duePage = 0;
  const client = { search: vi.fn(() => Promise.resolve(pages[page++] ?? hits([]))) };
  const listings = {
    loadSources: vi.fn().mockResolvedValue(new Map(found === undefined ? [] : [['l1', found]])),
  };
  const repository = { insertMatches: vi.fn(() => Promise.resolve(due[duePage++] ?? [])) };
  const scheduler = { schedule: vi.fn().mockResolvedValue(undefined) };
  const guard = { ensureReady: vi.fn().mockResolvedValue(undefined) };
  const service = new SavedSearchMatchingService(
    client as unknown as SearchClient,
    env,
    listings as unknown as SearchRepository,
    repository as unknown as AlertsRepository,
    scheduler as unknown as SavedSearchAlertScheduler,
    guard as unknown as SavedSearchesIndexGuard,
    settings,
  );
  return { client, repository, scheduler, guard, service };
}

describe('SavedSearchMatchingService', () => {
  it('skips listings that are gone or not searchable', async () => {
    const gone = setup(undefined, []);
    expect(await gone.service.match('l1')).toEqual({
      skipped: true,
      reason: 'listing not searchable',
    });
    const suspended = setup(source({ sellerStatus: 'suspended' }), []);
    expect(await suspended.service.match('l1')).toMatchObject({ skipped: true });
    expect(suspended.client.search).not.toHaveBeenCalled();
  });

  it('percolates the listing document and schedules alerts of new matches', async () => {
    const { client, repository, scheduler, guard, service } = setup(
      source(),
      [hits(['s1', 's2'])],
      [[{ savedSearchId: 's1', delayMs: 0 }]],
    );

    expect(await service.match('l1')).toEqual({ skipped: false, matched: 2, scheduled: 1 });

    expect(guard.ensureReady).toHaveBeenCalled();
    const document = toListingSearchDocument(source());
    if (document === null) throw new Error('not searchable');
    expect(client.search).toHaveBeenCalledWith({
      index: 'bholtav-saved-searches',
      body: buildSavedSearchPercolateBody(document, { searchAfter: undefined }),
    });
    expect(repository.insertMatches).toHaveBeenCalledWith('l1', 'seller', ['s1', 's2'], 60);
    expect(scheduler.schedule).toHaveBeenCalledWith('s1', 0);
  });

  it('never records matches of the seller’s own saved searches', async () => {
    const { repository, service } = setup(source(), [hits(['s1'], 'seller')]);
    await service.match('l1');
    expect(repository.insertMatches).toHaveBeenCalledWith('l1', 'seller', [], 60);
  });

  it('pages through all matches with search_after', async () => {
    const full = Array.from(
      { length: SAVED_SEARCH_PERCOLATE_PAGE_SIZE },
      (_, i) => `s${String(i).padStart(4, '0')}`,
    );
    const { client, service } = setup(source(), [hits(full), hits(['s9999'])]);

    expect(await service.match('l1')).toMatchObject({
      matched: SAVED_SEARCH_PERCOLATE_PAGE_SIZE + 1,
    });
    expect(client.search).toHaveBeenCalledTimes(2);
    expect(client.search).toHaveBeenLastCalledWith({
      index: 'bholtav-saved-searches',
      body: expect.objectContaining({ search_after: [full[full.length - 1]] }) as unknown,
    });
  });
});

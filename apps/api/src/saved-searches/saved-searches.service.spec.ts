import type * as DbModule from '@bholtav/db';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import {
  enqueueSavedSearchEvent,
  type SavedSearch as SavedSearchRow,
  SavedSearchOutboxEvent,
  type Tx,
} from '@bholtav/db';
import {
  attributeSchemaSchema,
  listingSearchQuerySchema,
  MAX_SAVED_SEARCHES_PER_USER,
  SavedSearchErrorCode,
  ValidationMessage,
} from '@bholtav/validation';
import type { CategoriesService } from '../categories/categories.service.js';
import { lockActiveUser } from '../common/active-user.js';
import type { RateLimiter } from '../rate-limit/rate-limiter.service.js';
import type { SavedSearchesRepository } from './saved-searches.repository.js';
import {
  savedSearchParamsHash,
  SavedSearchesService,
  toMatchParams,
  toSavedSearch,
} from './saved-searches.service.js';

vi.mock('../common/active-user.js', () => ({ lockActiveUser: vi.fn() }));
vi.mock('@bholtav/db', async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  enqueueSavedSearchEvent: vi.fn(),
}));

const USER = '0193f1a2-0000-7000-8000-000000000b01';
const SEARCH = '0193f1a2-0000-7000-8000-000000000501';
const MOBILES = '0193f1a2-0000-7000-8000-0000000000c1';
const tx = {} as unknown as Tx;

const fields = attributeSchemaSchema.parse([
  {
    key: 'brand',
    type: 'select',
    label: { en: 'Brand' },
    filterable: true,
    options: [
      { value: 'samsung', label: { en: 'Samsung' } },
      { value: 'apple', label: { en: 'Apple' } },
    ],
  },
  { key: 'ramGb', type: 'integer', label: { en: 'RAM' }, filterable: true },
]);

function row(values: Partial<SavedSearchRow> = {}): SavedSearchRow {
  return {
    id: SEARCH,
    userId: USER,
    name: 'Phones in Mumbai',
    params: { q: 'phone' },
    paramsHash: 'a'.repeat(64),
    searchParams: { text: 'phone' },
    alertsEnabled: true,
    lastAlertedAt: null,
    lastSeenAt: new Date('2026-12-01T00:00:00.000Z'),
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...values,
  };
}

describe('toMatchParams', () => {
  it('keeps the filters, rounds the position and leaves out sort, window and empty values', () => {
    const query = listingSearchQuerySchema.parse({
      q: 'samsung phone',
      category: 'mobiles',
      condition: 'good,like_new',
      priceMin: '100000',
      priceMax: '2000000',
      lat: '19.13642',
      lng: '72.82961',
      radiusKm: '10',
      postedWithin: '7d',
      verified: 'true',
      sort: 'price_asc',
      'attr.brand': 'samsung',
    });
    expect(
      toMatchParams(query, {
        categoryId: MOBILES,
        attributes: [{ key: 'brand', values: ['samsung'] }],
      }),
    ).toEqual({
      text: 'samsung phone',
      categoryId: MOBILES,
      attributes: [{ key: 'brand', values: ['samsung'] }],
      priceMin: 100_000,
      priceMax: 2_000_000,
      conditions: ['good', 'like_new'],
      verifiedOnly: true,
      origin: { lat: 19.14, lng: 72.83 },
      radiusKm: 10,
    });
  });

  it('is empty for a search without filters', () => {
    const query = listingSearchQuerySchema.parse({});
    expect(toMatchParams(query, { categoryId: undefined, attributes: [] })).toEqual({});
  });
});

describe('savedSearchParamsHash', () => {
  it('does not depend on the order of the parameters', () => {
    expect(savedSearchParamsHash({ q: 'sofa', sort: 'newest' })).toBe(
      savedSearchParamsHash({ sort: 'newest', q: 'sofa' }),
    );
    expect(savedSearchParamsHash({ q: 'sofa' })).toMatch(/^[0-9a-f]{64}$/);
    expect(savedSearchParamsHash({ q: 'sofa' })).not.toBe(savedSearchParamsHash({ q: 'sofas' }));
  });
});

describe('toSavedSearch', () => {
  it('caps the new match count', () => {
    expect(toSavedSearch({ search: row(), newMatchCount: 250 })).toEqual({
      id: SEARCH,
      name: 'Phones in Mumbai',
      params: { q: 'phone' },
      alertsEnabled: true,
      newMatchCount: 99,
      createdAt: '2026-12-01T00:00:00.000Z',
    });
  });
});

describe('SavedSearchesService', () => {
  function setup(state: { duplicate?: boolean; count?: number; current?: SavedSearchRow } = {}) {
    const repository = {
      primary: { transaction: (run: (tx: Tx) => Promise<unknown>) => run(tx) },
      hasParams: vi.fn().mockResolvedValue(state.duplicate ?? false),
      count: vi.fn().mockResolvedValue(state.count ?? 0),
      insert: vi.fn((_tx: Tx, values: Partial<SavedSearchRow>) =>
        Promise.resolve(row({ ...values })),
      ),
      lockOwned: vi.fn().mockResolvedValue('current' in state ? state.current : row()),
      update: vi.fn().mockResolvedValue(undefined),
      find: vi.fn().mockResolvedValue({ search: row(), newMatchCount: 3 }),
      delete: vi.fn().mockResolvedValue(row()),
      markSeen: vi.fn().mockResolvedValue(true),
    };
    const categories = {
      searchScope: vi.fn((ref: string | undefined) =>
        Promise.resolve({
          category: ref === undefined ? undefined : { id: MOBILES, fields },
          facetCategoryIds: [],
        }),
      ),
    };
    const limiter = { consume: vi.fn().mockResolvedValue(undefined) };
    const service = new SavedSearchesService(
      repository as unknown as SavedSearchesRepository,
      categories as unknown as CategoriesService,
      limiter as unknown as RateLimiter,
    );
    return { service, repository, categories };
  }

  beforeEach(() => {
    vi.mocked(lockActiveUser).mockResolvedValue(true);
    vi.mocked(enqueueSavedSearchEvent).mockReset();
  });

  it('saves the normalised parameters and the resolved filters, with an outbox event', async () => {
    const { service, repository } = setup();
    const saved = await service.create(USER, {
      name: 'Samsung phones',
      params: {
        q: 'phone',
        category: 'mobiles',
        'attr.brand': 'samsung',
        'attr.ramGb.min': '4',
        cursor: 'abc',
        limit: '20',
        utm_source: 'share',
      },
      alertsEnabled: true,
    });
    const params = {
      q: 'phone',
      category: 'mobiles',
      sort: 'relevance',
      'attr.brand': 'samsung',
      'attr.ramGb.min': '4',
    };
    expect(repository.insert).toHaveBeenCalledWith(tx, {
      userId: USER,
      name: 'Samsung phones',
      params,
      paramsHash: savedSearchParamsHash(params),
      searchParams: {
        text: 'phone',
        categoryId: MOBILES,
        attributes: [
          { key: 'brand', values: ['samsung'] },
          { key: 'ramGb', min: 4 },
        ],
      },
      alertsEnabled: true,
    });
    expect(enqueueSavedSearchEvent).toHaveBeenCalledWith(
      tx,
      SavedSearchOutboxEvent.Created,
      expect.objectContaining({ userId: USER }),
    );
    expect(saved.newMatchCount).toBe(0);
  });

  it('reports invalid filters at params.<name>', async () => {
    const { service, repository } = setup();
    const error = await service
      .create(USER, { name: 'x', params: { radiusKm: '10' }, alertsEnabled: true })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      issues: [{ path: ['params', 'radiusKm'], message: ValidationMessage.SearchLocationRequired }],
    });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('reports invalid category fields at params.attr.<key>', async () => {
    const { service } = setup();
    const error = await service
      .create(USER, {
        name: 'x',
        params: { category: 'mobiles', 'attr.brand': 'nokia' },
        alertsEnabled: true,
      })
      .catch((caught: unknown) => caught);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      issues: [
        { path: ['params', 'attr.brand'], message: ValidationMessage.SearchAttributeFilterInvalid },
      ],
    });
  });

  it('refuses the same filters twice and more than the limit', async () => {
    const duplicate = setup({ duplicate: true });
    await expect(
      duplicate.service.create(USER, { name: 'x', params: { q: 'sofa' }, alertsEnabled: true }),
    ).rejects.toEqual(new ConflictException(SavedSearchErrorCode.Duplicate));

    const full = setup({ count: MAX_SAVED_SEARCHES_PER_USER });
    await expect(
      full.service.create(USER, { name: 'x', params: { q: 'sofa' }, alertsEnabled: true }),
    ).rejects.toEqual(new ConflictException(SavedSearchErrorCode.LimitReached));
    expect(enqueueSavedSearchEvent).not.toHaveBeenCalled();
  });

  it('writes an event only when the alerts setting changes', async () => {
    const { service, repository } = setup();
    await service.update(USER, SEARCH, { name: 'Renamed' });
    expect(repository.update).toHaveBeenCalledWith(tx, SEARCH, { name: 'Renamed' });
    expect(enqueueSavedSearchEvent).not.toHaveBeenCalled();

    await service.update(USER, SEARCH, { alertsEnabled: true });
    expect(enqueueSavedSearchEvent).not.toHaveBeenCalled();

    const updated = await service.update(USER, SEARCH, { alertsEnabled: false });
    expect(enqueueSavedSearchEvent).toHaveBeenCalledWith(
      tx,
      SavedSearchOutboxEvent.Updated,
      expect.objectContaining({ id: SEARCH, userId: USER }),
    );
    expect(updated.newMatchCount).toBe(3);
  });

  it("answers 404 for another user's or a missing search", async () => {
    const { service, repository } = setup({ current: undefined });
    await expect(service.update(USER, SEARCH, { name: 'x' })).rejects.toEqual(
      new NotFoundException(SavedSearchErrorCode.NotFound),
    );
    repository.delete.mockResolvedValue(undefined);
    await expect(service.delete(USER, SEARCH)).rejects.toEqual(
      new NotFoundException(SavedSearchErrorCode.NotFound),
    );
    repository.markSeen.mockResolvedValue(false);
    await expect(service.markSeen(USER, SEARCH)).rejects.toEqual(
      new NotFoundException(SavedSearchErrorCode.NotFound),
    );
    expect(enqueueSavedSearchEvent).not.toHaveBeenCalled();
  });

  it('writes a deleted event when deleting', async () => {
    const { service } = setup();
    await service.delete(USER, SEARCH);
    expect(enqueueSavedSearchEvent).toHaveBeenCalledWith(
      tx,
      SavedSearchOutboxEvent.Deleted,
      expect.objectContaining({ id: SEARCH }),
    );
  });
});

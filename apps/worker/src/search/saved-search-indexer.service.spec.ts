import { buildListingMatchQuery } from '@bholtav/search';
import type { SavedSearchIndexRow } from './saved-search-index.repository.js';
import { buildSavedSearchBulkBody } from './saved-search-indexer.service.js';

const target = { index: 'bholtav-saved-searches', isAlias: true };
const CATEGORY_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f72';

function row(overrides: Partial<SavedSearchIndexRow> = {}): SavedSearchIndexRow {
  return {
    id: 's1',
    userId: 'u1',
    alertsEnabled: true,
    searchParams: { text: 'sofa', categoryId: CATEGORY_ID, priceMax: 2_000_000 },
    updatedAt: new Date('2026-12-21T10:00:00.123Z'),
    ...overrides,
  };
}

describe('buildSavedSearchBulkBody', () => {
  it('indexes a saved search with alerts on as its match query, versioned by updated_at', () => {
    const body = buildSavedSearchBulkBody(target, ['s1'], new Map([['s1', row()]]));
    expect(body).toEqual([
      {
        index: {
          _index: 'bholtav-saved-searches',
          _id: 's1',
          version: Date.parse('2026-12-21T10:00:00.123Z'),
          version_type: 'external_gte',
        },
      },
      {
        query: buildListingMatchQuery({
          text: 'sofa',
          categoryId: CATEGORY_ID,
          priceMax: 2_000_000,
        }),
        savedSearchId: 's1',
        userId: 'u1',
      },
    ]);
  });

  it('deletes saved searches with alerts off (versioned) and missing ones (unversioned)', () => {
    const off = row({ id: 's2', alertsEnabled: false });
    const body = buildSavedSearchBulkBody(target, ['s2', 'gone'], new Map([['s2', off]]));
    expect(body).toEqual([
      {
        delete: {
          _index: 'bholtav-saved-searches',
          _id: 's2',
          version: off.updatedAt.getTime(),
          version_type: 'external_gte',
        },
      },
      { delete: { _index: 'bholtav-saved-searches', _id: 'gone' } },
    ]);
  });

  it('removes a saved search whose stored filters are invalid, and reports it', () => {
    const onInvalid = vi.fn();
    const bad = row({ searchParams: { categoryId: 'not-a-uuid' } });
    const body = buildSavedSearchBulkBody(target, ['s1'], new Map([['s1', bad]]), onInvalid);
    expect(body).toEqual([
      {
        delete: {
          _index: 'bholtav-saved-searches',
          _id: 's1',
          version: bad.updatedAt.getTime(),
          version_type: 'external_gte',
        },
      },
    ]);
    expect(onInvalid).toHaveBeenCalledWith('s1', expect.any(String));
  });
});

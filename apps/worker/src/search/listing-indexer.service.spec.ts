import type { ListingIndexSource } from '@bholtav/search';
import { buildBulkBody, summarizeBulkResponse } from './listing-indexer.service.js';

const target = { index: 'bholtav-listings', isAlias: true };

function source(overrides: Partial<ListingIndexSource> = {}): ListingIndexSource {
  return {
    id: 'l1',
    sellerId: 's1',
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

describe('buildBulkBody', () => {
  it('indexes active listings with external versions from updated_at', () => {
    const body = buildBulkBody(target, ['l1'], new Map([['l1', source()]]));
    expect(body[0]).toEqual({
      index: {
        _index: 'bholtav-listings',
        _id: 'l1',
        version: Date.parse('2026-12-02T00:00:00.123Z'),
        version_type: 'external_gte',
      },
    });
    expect(body[1]).toMatchObject({ id: 'l1', approxLocation: { lat: 19.14, lon: 72.83 } });
  });

  it('deletes listings that are not active, and missing listings without a version', () => {
    const sold = source({ id: 'l2', status: 'sold' });
    const body = buildBulkBody(target, ['l2', 'gone'], new Map([['l2', sold]]));
    expect(body).toEqual([
      {
        delete: {
          _index: 'bholtav-listings',
          _id: 'l2',
          version: sold.updatedAt.getTime(),
          version_type: 'external_gte',
        },
      },
      { delete: { _index: 'bholtav-listings', _id: 'gone' } },
    ]);
  });

  it('deletes listings of a seller who is not active', () => {
    const body = buildBulkBody(
      target,
      ['l1'],
      new Map([['l1', source({ sellerStatus: 'suspended' })]]),
    );
    expect(Object.keys(body[0] ?? {})).toEqual(['delete']);
  });
});

describe('summarizeBulkResponse', () => {
  it('counts writes, accepts version conflicts and deletes of missing documents', () => {
    expect(
      summarizeBulkResponse([
        { index: { status: 201 } },
        { index: { status: 409, error: { type: 'version_conflict_engine_exception' } } },
        { delete: { status: 404, result: 'not_found' } },
        { delete: { status: 200, result: 'deleted' } },
      ]),
    ).toEqual({ indexed: 1, deleted: 2, stale: 1 });
  });

  it('throws on any other failure, so the job is retried', () => {
    expect(() =>
      summarizeBulkResponse([
        { index: { status: 201 } },
        {
          index: {
            status: 429,
            error: { type: 'es_rejected_execution_exception', reason: 'busy' },
          },
        },
      ]),
    ).toThrow(/1 item\(s\): index 429 es_rejected_execution_exception: busy/);
  });

  it('throws when the alias is missing instead of creating an index', () => {
    expect(() =>
      summarizeBulkResponse([
        {
          index: { status: 404, error: { type: 'index_not_found_exception', reason: 'no alias' } },
        },
      ]),
    ).toThrow(/index_not_found_exception/);
  });
});

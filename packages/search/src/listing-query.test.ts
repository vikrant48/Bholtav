import { describe, expect, it } from 'vitest';
import {
  buildListingMatchQuery,
  buildListingSearchBody,
  type ListingSearchParams,
  parseListingSearchResponse,
  sortClauses,
} from './listing-query.js';

const now = new Date('2026-12-20T10:00:00Z');
const origin = { lat: 19.08, lng: 72.88 };

function params(overrides: Partial<ListingSearchParams> = {}): ListingSearchParams {
  return { sort: 'newest', size: 20, now, ...overrides };
}

type Json = Record<string, unknown>;
const at = (value: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], value);

describe('buildListingSearchBody', () => {
  it('reads only card fields and never asks for private data', () => {
    const body = buildListingSearchBody(params());
    const includes = at(body, '_source', 'includes') as string[];
    expect(includes).toContain('approxLocation');
    expect(includes).not.toContain('description');
    expect(JSON.stringify(body)).not.toMatch(/minPrice|"location"/);
    expect(body['track_total_hits']).toBe(false);
  });

  it('puts every filter in the query when no facets are asked for', () => {
    const body = buildListingSearchBody(
      params({
        categoryId: 'c1',
        priceMin: 100_000,
        priceMax: 500_000,
        conditions: ['new', 'good'],
        postedWithin: '7d',
        verifiedOnly: true,
        origin,
        radiusKm: 10,
        excludeSellerId: 's1',
        attributes: [
          { key: 'brand', values: ['samsung'] },
          { key: 'ramGb', min: 4 },
        ],
      }),
    );
    const bool = at(body, 'query', 'bool') as Json;
    const filter = bool['filter'] as Json[];
    expect(filter).toContainEqual({ term: { categoryIds: 'c1' } });
    expect(filter).toContainEqual({
      geo_distance: { distance: '10km', approxLocation: { lat: 19.08, lon: 72.88 } },
    });
    expect(filter).toContainEqual({
      range: { pricePaise: { gte: 100_000, lte: 500_000 } },
    });
    expect(filter).toContainEqual({ terms: { condition: ['new', 'good'] } });
    expect(filter).toContainEqual({ term: { sellerVerified: true } });
    expect(filter).toContainEqual({
      range: { publishedAt: { gte: '2026-12-13T10:00:00.000Z' } },
    });
    expect(filter).toContainEqual({
      nested: {
        path: 'attributes',
        query: {
          bool: {
            filter: [
              { term: { 'attributes.key': 'ramGb' } },
              { range: { 'attributes.number': { gte: 4 } } },
            ],
          },
        },
      },
    });
    expect(bool['must_not']).toEqual([{ term: { sellerId: 's1' } }]);
    expect(body['post_filter']).toBeUndefined();
    expect(body['aggs']).toBeUndefined();
  });

  it('moves facet filters to post_filter and counts each facet without its own filter', () => {
    const body = buildListingSearchBody(
      params({
        categoryId: 'c1',
        conditions: ['new'],
        priceMax: 500_000,
        attributes: [{ key: 'brand', values: ['samsung'] }],
        facets: {
          attributes: [
            { key: 'brand', kind: 'choice' },
            { key: 'ramGb', kind: 'range' },
          ],
        },
      }),
    );
    expect(at(body, 'query', 'bool', 'filter')).toEqual([{ term: { categoryIds: 'c1' } }]);
    expect(at(body, 'post_filter', 'bool', 'filter')).toHaveLength(3);
    const conditionFilters = at(body, 'aggs', 'conditions', 'filter', 'bool', 'filter') as Json[];
    expect(conditionFilters).toHaveLength(2);
    expect(JSON.stringify(conditionFilters)).not.toContain('"condition"');
    const brandFilters = at(body, 'aggs', 'attr_brand', 'filter', 'bool', 'filter') as Json[];
    expect(JSON.stringify(brandFilters)).not.toContain('samsung');
    expect(at(body, 'aggs', 'attr_ramGb', 'aggs', 'nested', 'aggs', 'key', 'aggs')).toEqual({
      stats: { stats: { field: 'attributes.number' } },
    });
    expect(body['track_total_hits']).toBe(1000);
  });

  it('scores text by relevance with a gentle freshness and distance boost', () => {
    const body = buildListingSearchBody(params({ text: 'मोबाइल', sort: 'relevance', origin }));
    const functionScore = at(body, 'query', 'function_score') as Json;
    expect(functionScore['boost_mode']).toBe('multiply');
    expect(functionScore['functions']).toHaveLength(3);
    expect(JSON.stringify(at(functionScore, 'query', 'bool', 'must'))).toContain('title.translit');
  });

  it('ranks the recommended feed by proximity, freshness and quality', () => {
    const body = buildListingSearchBody(params({ sort: 'recommended', origin }));
    const functionScore = at(body, 'query', 'function_score') as Json;
    expect(functionScore['boost_mode']).toBe('replace');
    expect(JSON.stringify(functionScore['functions'])).toContain('approxLocation');
    expect(body['sort']).toEqual(sortClauses('recommended', origin));
  });

  it('pages with search_after and always ends the sort with the id', () => {
    for (const sort of ['relevance', 'nearest', 'newest', 'price_asc', 'price_desc'] as const) {
      expect(sortClauses(sort, origin).at(-1)).toEqual({ id: { order: 'asc' } });
    }
    expect(() => sortClauses('nearest', undefined)).toThrow();
    const body = buildListingSearchBody(params({ searchAfter: [1_700_000_000_000, 'l9'] }));
    expect(body['search_after']).toEqual([1_700_000_000_000, 'l9']);
  });
});

describe('buildListingMatchQuery', () => {
  const all = params({
    text: 'sofa',
    categoryId: 'c1',
    priceMin: 100_000,
    priceMax: 500_000,
    conditions: ['new'],
    postedWithin: '7d',
    verifiedOnly: true,
    origin,
    radiusKm: 10,
    attributes: [{ key: 'material', values: ['wood'] }],
    facets: { attributes: [{ key: 'material', kind: 'choice' }] },
    sort: 'relevance',
  });

  it('is the bool query of the same search, minus posted within', () => {
    const match = buildListingMatchQuery(all);
    const search = buildListingSearchBody({ ...all, postedWithin: undefined, facets: undefined });
    expect(at(search, 'query', 'function_score', 'query')).toEqual(match);
    expect(JSON.stringify(match)).not.toContain('publishedAt');
  });

  it('has no scoring, sort, paging or facets', () => {
    const match = buildListingMatchQuery(all);
    expect(Object.keys(match)).toEqual(['bool']);
    const json = JSON.stringify(match);
    for (const absent of ['function_score', 'gauss', 'sort', 'aggs', 'post_filter']) {
      expect(json).not.toContain(absent);
    }
    expect(at(match, 'bool', 'filter')).toHaveLength(6);
    expect(JSON.stringify(at(match, 'bool', 'must'))).toContain('title.translit');
  });

  it('matches everything without filters', () => {
    expect(buildListingMatchQuery({})).toEqual({ bool: { filter: [] } });
  });
});

describe('parseListingSearchResponse', () => {
  it('reads hits, totals and facets', () => {
    const parsed = parseListingSearchResponse(
      {
        hits: {
          total: { value: 1000, relation: 'gte' },
          hits: [{ _source: { id: 'l1' }, sort: [1, 'l1'] }, { _source: null }],
        },
        aggregations: {
          categories: { values: { buckets: [{ key: 'c2', doc_count: 4 }] } },
          conditions: { values: { buckets: [{ key: 'new', doc_count: 3 }] } },
          price: { stats: { min: 100_000, max: 900_000 } },
          postedWithin: {
            values: { buckets: { '24h': { doc_count: 1 }, '7d': { doc_count: 2 } } },
          },
          verified: { doc_count: 5 },
          attr_brand: {
            nested: { key: { values: { buckets: [{ key: 'samsung', doc_count: 2 }] } } },
          },
          attr_ramGb: { nested: { key: { stats: { min: null, max: null } } } },
        },
      },
      [
        { key: 'brand', kind: 'choice' },
        { key: 'ramGb', kind: 'range' },
      ],
    );
    expect(parsed.hits).toEqual([{ source: { id: 'l1' }, sort: [1, 'l1'] }]);
    expect(parsed.total).toEqual({ value: 1000, exact: false });
    expect(parsed.facets).toEqual({
      categories: [{ value: 'c2', count: 4 }],
      conditions: [{ value: 'new', count: 3 }],
      postedWithin: [
        { value: '24h', count: 1 },
        { value: '7d', count: 2 },
      ],
      price: { min: 100_000, max: 900_000 },
      verifiedCount: 5,
      attributes: [
        { kind: 'choice', key: 'brand', values: [{ value: 'samsung', count: 2 }] },
        { kind: 'range', key: 'ramGb', min: null, max: null },
      ],
    });
  });

  it('has no facets or total when they were not asked for', () => {
    expect(parseListingSearchResponse({ hits: { hits: [] } }, undefined)).toEqual({
      hits: [],
      total: null,
      facets: null,
    });
  });
});

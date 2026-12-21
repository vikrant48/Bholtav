import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  defaultSort,
  emptySearchState,
  paramsKey,
  parseSearchState,
  parseSearchView,
  queryString,
  searchApiParams,
  searchHref,
  searchUrlParams,
} from './search-url';

describe('parseSearchState', () => {
  it('reads every filter from the query (prices in paise, field filters)', () => {
    const state = parseSearchState({
      q: '  samsung   phone ',
      category: 'mobiles',
      condition: 'new,like_new',
      priceMin: '500000',
      priceMax: '2000000',
      lat: '28.61',
      lng: '77.2',
      radiusKm: '10',
      postedWithin: '7d',
      verified: 'true',
      sort: 'nearest',
      'attr.brand': ['samsung', 'apple'],
      'attr.ram.min': '4',
      view: 'map',
      cursor: 'abc',
      utm_source: 'whatsapp',
    });
    expect(state).toEqual({
      q: 'samsung phone',
      category: 'mobiles',
      conditions: ['new', 'like_new'],
      priceMin: 500_000,
      priceMax: 2_000_000,
      location: { lat: 28.61, lng: 77.2 },
      radiusKm: 10,
      postedWithin: '7d',
      verifiedOnly: true,
      sort: 'nearest',
      attributes: [
        { key: 'brand', values: ['samsung', 'apple'] },
        { key: 'ram', min: 4 },
      ],
    });
  });

  it('defaults to everything, newest first', () => {
    expect(emptySearchState()).toEqual({
      q: undefined,
      category: undefined,
      conditions: [],
      priceMin: undefined,
      priceMax: undefined,
      location: undefined,
      radiusKm: undefined,
      postedWithin: undefined,
      verifiedOnly: false,
      sort: 'newest',
      attributes: [],
    });
    expect(parseSearchState({ q: 'cycle' }).sort).toBe('relevance');
  });

  it('drops bad parameters of an old or edited link instead of failing', () => {
    const state = parseSearchState({
      q: 'bike',
      condition: 'broken',
      priceMin: 'cheap',
      radiusKm: '10',
      sort: 'nearest',
      'attr.brand': 'hero',
    });
    expect(state.q).toBe('bike');
    expect(state.conditions).toEqual([]);
    expect(state.priceMin).toBeUndefined();
    // No location: distance and "nearest" are dropped; field filters need a category.
    expect(state.radiusKm).toBeUndefined();
    expect(state.sort).toBe('relevance');
    expect(state.attributes).toEqual([]);
  });

  it('drops a half location', () => {
    const state = parseSearchState({ lat: '12.9', category: 'mobiles' });
    expect(state.location).toBeUndefined();
    expect(state.category).toBe('mobiles');
  });
});

describe('parseSearchView', () => {
  it('reads grid, list or map (grid by default)', () => {
    expect(parseSearchView({ view: 'map' })).toBe('map');
    expect(parseSearchView({ view: ['list', 'map'] })).toBe('list');
    expect(parseSearchView({ view: 'table' })).toBe('grid');
    expect(parseSearchView({})).toBe('grid');
  });
});

describe('URLs', () => {
  it('leaves the default sort and fixed parameters out, and keeps the view', () => {
    const state = parseSearchState({ category: 'mobiles', condition: 'good', sort: 'newest' });
    expect(searchUrlParams(state)).toEqual({ category: 'mobiles', condition: 'good' });
    expect(searchUrlParams(state, 'list', ['category'])).toEqual({
      condition: 'good',
      view: 'list',
    });
    expect(searchHref('/c/mobiles', state, 'grid', ['category'])).toBe('/c/mobiles?condition=good');
    expect(searchHref('/search', emptySearchState())).toBe('/search');
  });

  it('round-trips through the URL', () => {
    const state = parseSearchState({
      q: 'iphone',
      category: 'mobile-phones',
      priceMax: '5000000',
      sort: 'price_asc',
      'attr.brand': 'apple',
    });
    const params = new URLSearchParams(queryString(searchUrlParams(state)).slice(1));
    expect(parseSearchState(Object.fromEntries(params))).toEqual(state);
  });

  it('formats query strings', () => {
    expect(queryString({})).toBe('');
    expect(queryString({ q: 'a b' })).toBe('?q=a+b');
  });
});

describe('searchApiParams', () => {
  it('adds the buyer location for distances when the search has none', () => {
    const params = searchApiParams(parseSearchState({ q: 'sofa' }), { lat: 12.97, lng: 77.59 });
    expect(params).toEqual({
      q: 'sofa',
      lat: '12.97',
      lng: '77.59',
      sort: 'relevance',
      limit: '20',
    });
  });

  it("keeps the search's own location and adds the cursor", () => {
    const state = parseSearchState({ lat: '19.08', lng: '72.88', radiusKm: '30' });
    expect(searchApiParams(state, { lat: 1, lng: 2 }, 'next-page', 10)).toMatchObject({
      lat: '19.08',
      lng: '72.88',
      radiusKm: '30',
      cursor: 'next-page',
      limit: '10',
    });
  });
});

describe('helpers', () => {
  it('sorts keys for a stable key', () => {
    expect(paramsKey({ b: '2', a: '1' })).toBe(paramsKey({ a: '1', b: '2' }));
    expect(paramsKey({ a: '1' })).not.toBe(paramsKey({ a: '2' }));
  });

  it('counts filters but not text, sort or what the page fixes', () => {
    const state = parseSearchState({
      q: 'phone',
      category: 'mobiles',
      condition: 'good,new',
      priceMin: '100',
      lat: '1',
      lng: '2',
      radiusKm: '5',
      verified: 'true',
      'attr.brand': 'apple',
      sort: 'price_asc',
    });
    expect(activeFilterCount(state)).toBe(6);
    expect(activeFilterCount(state, { category: true, location: true })).toBe(4);
    expect(activeFilterCount(emptySearchState())).toBe(0);
  });

  it('knows the default sort', () => {
    expect(defaultSort(undefined)).toBe('newest');
    expect(defaultSort('x')).toBe('relevance');
  });
});

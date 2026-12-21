import { describe, expect, it } from '@jest/globals';
import { findCity } from '@bholtav/validation';
import {
  activeFilterCount,
  cityParams,
  clearFilters,
  paiseToRupeesText,
  parseSearchParams,
  routeParamsPatch,
  rupeesTextToPaise,
  toApiParams,
  toRouteParams,
  withAttributeRange,
  withAttributeValues,
  withCategory,
} from './search-state';

describe('parseSearchParams', () => {
  it('reads a shared search link with category fields', () => {
    const state = parseSearchParams({
      q: 'iphone',
      category: 'mobiles',
      condition: 'good,like_new',
      priceMin: '500000',
      'attr.brand': 'apple,samsung',
      'attr.ram.min': '4',
      verified: 'true',
    });
    expect(state).toMatchObject({
      q: 'iphone',
      category: 'mobiles',
      conditions: ['good', 'like_new'],
      priceMin: 500_000,
      verifiedOnly: true,
      sort: 'relevance',
      location: undefined,
      attributes: [
        { key: 'brand', values: ['apple', 'samsung'] },
        { key: 'ram', min: 4 },
      ],
    });
  });

  it('joins repeated parameters and ignores the page and other route parameters', () => {
    const state = parseSearchParams({
      condition: ['good', 'fair'],
      cursor: 'abc',
      limit: '5',
      slug: 'mobiles',
    });
    expect(state.conditions).toEqual(['good', 'fair']);
    expect(state).not.toHaveProperty('cursor');
    expect(state).not.toHaveProperty('limit');
  });

  it('keeps a radius and "nearest" without a location in the link (the buyer’s applies)', () => {
    const state = parseSearchParams({ radiusKm: '10', sort: 'nearest' });
    expect(state.radiusKm).toBe(10);
    expect(state.sort).toBe('nearest');
    expect(state.location).toBeUndefined();
  });

  it('keeps a location named in the link', () => {
    expect(parseSearchParams({ lat: '18.52', lng: '73.86' }).location).toEqual({
      lat: 18.52,
      lng: 73.86,
    });
  });

  it('drops invalid parameters instead of the whole search', () => {
    const state = parseSearchParams({
      q: 'sofa',
      priceMin: 'cheap',
      sort: 'random',
      'attr.brand': 'apple',
      lat: '12.9',
    });
    expect(state.q).toBe('sofa');
    expect(state.priceMin).toBeUndefined();
    expect(state.sort).toBe('relevance');
    // Category fields need a category; half a location is no location.
    expect(state.attributes).toEqual([]);
    expect(state.location).toBeUndefined();
  });
});

describe('route parameters', () => {
  it('round-trips and leaves the default sort out', () => {
    const params = {
      q: 'bike',
      category: 'vehicles',
      'attr.year.min': '2018',
      postedWithin: '7d',
    };
    const state = parseSearchParams(params);
    expect(toRouteParams(state)).toEqual(params);
    expect(toRouteParams({ ...state, sort: 'price_asc' })['sort']).toBe('price_asc');
  });

  it('clears search parameters that are no longer used, but not the route’s own', () => {
    const current = { slug: 'mobiles', q: 'old', 'attr.brand': 'apple', category: 'mobiles' };
    const next = parseSearchParams({ q: 'new' });
    expect(routeParamsPatch(current, next)).toEqual({
      q: 'new',
      'attr.brand': undefined,
      category: undefined,
    });
  });

  it('builds a city search', () => {
    const pune = findCity('pune');
    expect(pune).toBeDefined();
    if (pune === undefined) return;
    expect(parseSearchParams(cityParams(pune))).toMatchObject({
      location: { lat: pune.lat, lng: pune.lng },
      radiusKm: pune.radiusKm,
    });
  });
});

describe('toApiParams', () => {
  it('adds the buyer’s location when the link has none', () => {
    const state = parseSearchParams({ radiusKm: '25', sort: 'nearest' });
    expect(toApiParams(state, { lat: 12.97, lng: 77.59 })).toEqual({
      lat: '12.97',
      lng: '77.59',
      radiusKm: '25',
      sort: 'nearest',
      limit: '20',
    });
  });

  it('prefers the location in the link', () => {
    const state = parseSearchParams({ lat: '18.52', lng: '73.86' });
    expect(toApiParams(state, { lat: 12.97, lng: 77.59 })).toMatchObject({
      lat: '18.52',
      lng: '73.86',
    });
  });

  it('leaves out a radius and "nearest" when there is no location at all', () => {
    const state = parseSearchParams({ q: 'tv', radiusKm: '25', sort: 'nearest' });
    expect(toApiParams(state, null)).toEqual({ q: 'tv', sort: 'relevance', limit: '20' });
  });
});

describe('filters', () => {
  it('counts the filters that are set', () => {
    const state = parseSearchParams({
      q: 'tv',
      category: 'electronics',
      priceMin: '100',
      priceMax: '900',
      condition: 'good',
      verified: 'true',
      'attr.brand': 'sony',
    });
    expect(activeFilterCount(state)).toBe(5);
    expect(activeFilterCount(state, true)).toBe(4);
    expect(activeFilterCount(clearFilters(state))).toBe(0);
    expect(clearFilters(state, true).category).toBe('electronics');
    expect(clearFilters(state).q).toBe('tv');
  });

  it('clears category fields when the category changes', () => {
    const state = parseSearchParams({ category: 'mobiles', 'attr.brand': 'apple' });
    expect(withCategory(state, 'mobiles')).toBe(state);
    expect(withCategory(state, 'furniture').attributes).toEqual([]);
  });

  it('sets and removes category field filters', () => {
    let filters = withAttributeValues([], 'brand', ['apple']);
    filters = withAttributeRange(filters, 'ram', 4, undefined);
    expect(filters).toEqual([
      { key: 'brand', values: ['apple'] },
      { key: 'ram', min: 4 },
    ]);
    filters = withAttributeValues(filters, 'brand', []);
    filters = withAttributeRange(filters, 'ram', undefined, undefined);
    expect(filters).toEqual([]);
  });

  it('turns typed rupees into paise', () => {
    expect(rupeesTextToPaise('')).toBeUndefined();
    expect(rupeesTextToPaise(' 25,000 ')).toBe(2_500_000);
    expect(rupeesTextToPaise('12.5')).toBeNull();
    expect(rupeesTextToPaise('-1')).toBeNull();
    expect(rupeesTextToPaise('999999999999')).toBeNull();
    expect(paiseToRupeesText(2_500_000)).toBe('25000');
    expect(paiseToRupeesText(undefined)).toBe('');
  });
});

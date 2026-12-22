import { createTranslator } from '@bholtav/i18n';
import { SAVED_SEARCH_NAME_MAX } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { parseSearchState } from '@/lib/browse/search-url';
import { webCatalogs } from '@/lib/i18n/catalogs';
import { CATEGORY_TREE } from '@/test-utils/listings';
import {
  clampName,
  defaultSavedSearchName,
  savedSearchHref,
  savedSearchParams,
} from './saved-search';

const t = createTranslator('en', webCatalogs);
const BUYER = { lat: 12.97, lng: 77.59 };

describe('savedSearchParams', () => {
  it('keeps the search and its sort but never paging', () => {
    const state = parseSearchState({ q: 'iphone', sort: 'price_asc', cursor: 'abc', limit: '5' });
    const params = savedSearchParams(state, BUYER);
    expect(params.q).toBe('iphone');
    expect(params.sort).toBe('price_asc');
    expect(params).not.toHaveProperty('cursor');
    expect(params).not.toHaveProperty('limit');
  });

  it('adds the buyer location only when the search depends on it', () => {
    expect(savedSearchParams(parseSearchState({ q: 'sofa' }), BUYER)).not.toHaveProperty('lat');
    // A URL never carries a radius without a location (the schema drops it), so the state is
    // built the way the filter sheet builds it before the buyer's location is filled in.
    const sofa = parseSearchState({ q: 'sofa' });
    const near = savedSearchParams({ ...sofa, radiusKm: 10 }, BUYER);
    expect(near.lat).toBe(String(BUYER.lat));
    expect(near.lng).toBe(String(BUYER.lng));
    expect(near.radiusKm).toBe('10');
    const nearest = savedSearchParams({ ...sofa, sort: 'nearest' }, BUYER);
    expect(nearest.lat).toBe(String(BUYER.lat));
    expect(nearest.sort).toBe('nearest');
  });
});

describe('defaultSavedSearchName', () => {
  const top = CATEGORY_TREE[0];
  if (top === undefined) throw new Error('test tree is empty');

  it('uses the text, the category, both, or "All items"', () => {
    expect(
      defaultSavedSearchName({ q: 'iphone', category: undefined }, CATEGORY_TREE, 'en', t),
    ).toBe('iphone');
    expect(
      defaultSavedSearchName({ q: undefined, category: top.slug }, CATEGORY_TREE, 'en', t),
    ).toBe(top.name.en);
    expect(
      defaultSavedSearchName({ q: 'iphone', category: top.slug }, CATEGORY_TREE, 'en', t),
    ).toBe(`“iphone” in ${top.name.en}`);
    expect(
      defaultSavedSearchName({ q: undefined, category: undefined }, CATEGORY_TREE, 'en', t),
    ).toBe('All items');
  });
});

describe('clampName', () => {
  it('cuts long names to the limit', () => {
    const name = clampName('x'.repeat(SAVED_SEARCH_NAME_MAX + 10));
    expect(Array.from(name)).toHaveLength(SAVED_SEARCH_NAME_MAX);
    expect(name.endsWith('…')).toBe(true);
    expect(clampName('  short  ')).toBe('short');
  });
});

describe('savedSearchHref', () => {
  it('opens the search page with the saved parameters', () => {
    expect(savedSearchHref({ q: 'iphone', sort: 'newest' })).toBe('/search?q=iphone&sort=newest');
    expect(savedSearchHref({})).toBe('/search');
  });
});

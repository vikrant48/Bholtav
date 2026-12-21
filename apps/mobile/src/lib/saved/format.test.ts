import { describe, expect, it } from '@jest/globals';
import type { Notification } from '@bholtav/api-client';
import { createTranslator } from '@bholtav/i18n';
import { SAVED_SEARCH_NAME_MAX } from '@bholtav/validation';
import { parseSearchParams } from '@/lib/buy/search-state';
import { appCatalogs } from '@/lib/i18n/catalogs';
import type { I18n } from '@/lib/i18n/i18n-context';
import {
  alertTarget,
  alertText,
  defaultSavedSearchName,
  newCountText,
  savedSearchParams,
} from './format';

const t: I18n['t'] = createTranslator('en', appCatalogs);

const SEARCH_ID = '0193b3a0-7c1e-7d2a-9f00-000000000001';
const LISTING_ID = '0193b3a0-7c1e-7d2a-9f00-000000000002';

function newMatches(count: number): Notification {
  return {
    id: '0193b3a0-7c1e-7d2a-9f00-000000000010',
    readAt: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    type: 'saved_search.new_matches',
    data: {
      savedSearchId: SEARCH_ID,
      savedSearchName: 'Phones',
      count,
      listingIds: [LISTING_ID],
      firstListingTitle: 'iPhone 13',
    },
  };
}

const priceDrop: Notification = {
  id: '0193b3a0-7c1e-7d2a-9f00-000000000011',
  readAt: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  type: 'favorite.price_drop',
  data: {
    listingId: LISTING_ID,
    listingTitle: 'iPhone 13',
    previousPricePaise: 3_500_000,
    pricePaise: 3_000_000,
  },
};

describe('defaultSavedSearchName', () => {
  it('names the search after its text and category', () => {
    expect(defaultSavedSearchName({ q: 'iphone' }, 'Mobiles', t)).toBe('“iphone” in Mobiles');
    expect(defaultSavedSearchName({ q: ' iphone ' }, null, t)).toBe('iphone');
    expect(defaultSavedSearchName({ q: undefined }, 'Mobiles', t)).toBe('Mobiles');
    expect(defaultSavedSearchName({ q: undefined }, null, t)).toBe('All items');
  });

  it('keeps the name within the limit', () => {
    const name = defaultSavedSearchName({ q: 'x'.repeat(100) }, null, t);
    expect(Array.from(name)).toHaveLength(SAVED_SEARCH_NAME_MAX);
  });
});

describe('savedSearchParams', () => {
  it('stores the search with the location used, without page size or cursor', () => {
    const state = parseSearchParams({ q: 'iphone', radiusKm: '10', sort: 'nearest' });
    const params = savedSearchParams(state, { lat: 12.97, lng: 77.59 });
    expect(params).toMatchObject({
      q: 'iphone',
      radiusKm: '10',
      sort: 'nearest',
      lat: '12.97',
      lng: '77.59',
    });
    expect(params).not.toHaveProperty('limit');
    expect(params).not.toHaveProperty('cursor');
  });
});

describe('newCountText', () => {
  it('shows the count, capped at 99+', () => {
    expect(newCountText(0, t)).toBeNull();
    expect(newCountText(3, t)).toBe('3 new');
    expect(newCountText(99, t)).toBe('99+ new');
  });
});

describe('alertText and alertTarget', () => {
  it('renders saved-search alerts (one item and several)', () => {
    expect(alertText(newMatches(1), t, 'en')).toBe('New item for “Phones”: iPhone 13');
    expect(alertText(newMatches(3), t, 'en')).toBe('3 new items for “Phones”');
    expect(alertTarget(newMatches(3))).toEqual({ kind: 'saved-search', savedSearchId: SEARCH_ID });
  });

  it('renders price drops with both prices', () => {
    expect(alertText(priceDrop, t, 'en')).toBe('iPhone 13 is now ₹30,000 (was ₹35,000)');
    expect(alertTarget(priceDrop)).toEqual({
      kind: 'listing',
      listingId: LISTING_ID,
      title: 'iPhone 13',
    });
  });
});

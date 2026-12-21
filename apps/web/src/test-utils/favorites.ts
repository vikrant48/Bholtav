// Test fixtures for favourites, saved searches, alerts and recently viewed (Step 13).
import type {
  Favorite,
  Notification,
  RecentlyViewedItem,
  SavedListing,
  SavedSearch,
} from '@bholtav/api-client';

export const SAVED_LISTING_ID = '0193b3a0-7c1e-7d2a-9f00-00000000d101';
export const SAVED_SEARCH_ID = '0193b3a0-7c1e-7d2a-9f00-00000000f101';

export function makeSavedListing(overrides: Partial<SavedListing> = {}): SavedListing {
  return {
    id: SAVED_LISTING_ID,
    title: 'iPhone 13, 128 GB',
    status: 'active',
    pricePaise: 3_200_000,
    openToOffers: true,
    condition: 'good',
    coverPhoto: { url: 'https://cdn.test/medium.webp', width: 800, height: 600 },
    locality: 'Koramangala',
    publishedAt: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

export function makeFavorite(overrides: Partial<Favorite> = {}): Favorite {
  return {
    listing: makeSavedListing(),
    savedAt: '2026-12-16T10:00:00.000Z',
    priceAtSavePaise: 3_500_000,
    priceDropped: true,
    ...overrides,
  };
}

export function makeSavedSearch(overrides: Partial<SavedSearch> = {}): SavedSearch {
  return {
    id: SAVED_SEARCH_ID,
    name: 'Phones near me',
    params: { q: 'iphone', category: 'mobiles' },
    alertsEnabled: true,
    newMatchCount: 3,
    createdAt: '2026-12-10T10:00:00.000Z',
    ...overrides,
  };
}

export function makeRecentlyViewed(
  overrides: Partial<RecentlyViewedItem> = {},
): RecentlyViewedItem {
  return { listing: makeSavedListing(), viewedAt: '2026-12-20T10:00:00.000Z', ...overrides };
}

export function makeNewMatchesAlert(
  overrides: Partial<Extract<Notification, { type: 'saved_search.new_matches' }>> = {},
): Notification {
  return {
    id: '0193b3a0-7c1e-7d2a-9f00-00000000a001',
    readAt: null,
    createdAt: '2026-12-21T09:00:00.000Z',
    type: 'saved_search.new_matches',
    data: {
      savedSearchId: SAVED_SEARCH_ID,
      savedSearchName: 'Phones near me',
      count: 3,
      listingIds: [SAVED_LISTING_ID],
      firstListingTitle: 'iPhone 13, 128 GB',
    },
    ...overrides,
  };
}

export function makePriceDropAlert(
  overrides: Partial<Extract<Notification, { type: 'favorite.price_drop' }>> = {},
): Notification {
  return {
    id: '0193b3a0-7c1e-7d2a-9f00-00000000a002',
    readAt: null,
    createdAt: '2026-12-21T08:00:00.000Z',
    type: 'favorite.price_drop',
    data: {
      listingId: SAVED_LISTING_ID,
      listingTitle: 'iPhone 13, 128 GB',
      previousPricePaise: 3_500_000,
      pricePaise: 3_200_000,
    },
    ...overrides,
  };
}

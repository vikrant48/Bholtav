// Test helpers only: favourites, saved searches, alerts and recently viewed.
import type {
  Favorite,
  MyProfile,
  Notification,
  SavedListing,
  SavedSearch,
} from '@bholtav/api-client';
import { uuid } from './sell-fixtures';

export const profile: MyProfile = {
  displayName: 'Asha',
  avatar: null,
  defaultLocation: null,
  defaultLocality: null,
  preferredLanguage: 'en',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

/** A saved / recently viewed listing; `n` makes the ID, title and price unique. */
export function savedListing(n: number, overrides: Partial<SavedListing> = {}): SavedListing {
  return {
    id: uuid(700 + n),
    title: `Phone ${String(n)}`,
    status: 'active',
    pricePaise: 3_000_000 + n * 100_00,
    openToOffers: true,
    condition: 'good',
    coverPhoto: { url: `https://cdn.test/saved-${String(n)}.webp`, width: 400, height: 300 },
    locality: 'Koramangala, Bengaluru',
    publishedAt: '2026-12-19T08:00:00.000Z',
    ...overrides,
  };
}

/** A listing that is no longer public: only ID, title and status. */
export function unavailableListing(n: number): SavedListing {
  return savedListing(n, {
    status: 'unavailable',
    pricePaise: null,
    openToOffers: null,
    condition: null,
    coverPhoto: null,
    locality: null,
    publishedAt: null,
  });
}

export function favorite(listing: SavedListing, overrides: Partial<Favorite> = {}): Favorite {
  return {
    listing,
    savedAt: '2026-12-20T09:00:00.000Z',
    priceAtSavePaise: listing.pricePaise ?? 0,
    priceDropped: false,
    ...overrides,
  };
}

export function savedSearch(n: number, overrides: Partial<SavedSearch> = {}): SavedSearch {
  return {
    id: uuid(800 + n),
    name: `Search ${String(n)}`,
    params: { q: `phone ${String(n)}`, sort: 'relevance' },
    alertsEnabled: true,
    newMatchCount: 0,
    createdAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

export function newMatchesAlert(n: number, search: SavedSearch, count: number): Notification {
  return {
    id: uuid(950 + n),
    readAt: null,
    createdAt: '2026-12-20T09:30:00.000Z',
    type: 'saved_search.new_matches',
    data: {
      savedSearchId: search.id,
      savedSearchName: search.name,
      count,
      listingIds: [uuid(701)],
      firstListingTitle: 'Phone 1',
    },
  };
}

export function priceDropAlert(n: number, listing: SavedListing): Notification {
  return {
    id: uuid(970 + n),
    readAt: null,
    createdAt: '2026-12-20T09:00:00.000Z',
    type: 'favorite.price_drop',
    data: {
      listingId: listing.id,
      listingTitle: listing.title,
      previousPricePaise: 3_500_000,
      pricePaise: 3_000_000,
    },
  };
}

/** An `offer.received` alert to the seller, with the buyer's range. */
export function offerReceivedAlert(n: number, listing: SavedListing): Notification {
  return {
    id: uuid(990 + n),
    readAt: null,
    createdAt: '2026-12-20T09:45:00.000Z',
    type: 'offer.received',
    data: {
      negotiationId: uuid(880 + n),
      conversationId: uuid(860 + n),
      listingId: listing.id,
      listingTitle: listing.title,
      role: 'seller',
      minPaise: 2_000_000,
      maxPaise: 2_500_000,
    },
  };
}

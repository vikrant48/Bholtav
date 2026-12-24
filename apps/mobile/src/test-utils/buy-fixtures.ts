// Test helpers only: listing cards, public listings and search results for the buy screens.
import type {
  HomeFeed,
  ListingCard,
  ListingSearchFacets,
  ListingSearchResult,
  PublicListing,
} from '@bholtav/api-client';
import { CATEGORY_ID, uuid } from './sell-fixtures';

export const SELLER_ID = uuid(900);

/** A search result / feed card; `n` makes the ID, title and price unique. */
export function listingCard(n: number, overrides: Partial<ListingCard> = {}): ListingCard {
  return {
    id: uuid(500 + n),
    categoryId: CATEGORY_ID,
    title: `Phone ${String(n)}`,
    pricePaise: 1_000_000 + n * 100_00,
    openToOffers: true,
    condition: 'good',
    coverPhoto: { url: `https://cdn.test/cover-${String(n)}.webp`, width: 400, height: 300 },
    photoCount: 3,
    hasVideo: true,
    locality: 'Koramangala, Bengaluru',
    approxLocation: { lat: 12.93 + n * 0.01, lng: 77.62 },
    distanceKm: 2.4,
    sellerVerified: true,
    publishedAt: '2026-12-20T08:00:00.000Z',
    ...overrides,
  };
}

export function emptyFacets(overrides: Partial<ListingSearchFacets> = {}): ListingSearchFacets {
  return {
    categories: [],
    conditions: [],
    postedWithin: [],
    price: null,
    verified: { count: 0 },
    attributes: [],
    ...overrides,
  };
}

export function searchResult(
  items: ListingCard[],
  overrides: Partial<ListingSearchResult> = {},
): ListingSearchResult {
  return {
    items,
    nextCursor: null,
    total: { value: items.length, exact: true },
    sort: 'newest',
    facets: emptyFacets(),
    ...overrides,
  };
}

export function homeFeed(overrides: Partial<HomeFeed> = {}): HomeFeed {
  return {
    location: null,
    sections: [
      { id: 'near_you', items: [listingCard(1)] },
      { id: 'recommended', items: [listingCard(2)] },
      { id: 'new', items: [listingCard(3), listingCard(4)] },
    ],
    ...overrides,
  };
}

export const PUBLIC_LISTING_ID = uuid(600);

export function publicListing(overrides: Partial<PublicListing> = {}): PublicListing {
  const variant = (n: number, size: string, width: number) => ({
    url: `https://cdn.test/photos/${String(n)}-${size}.webp`,
    width,
    height: Math.round((width * 3) / 4),
  });
  return {
    id: PUBLIC_LISTING_ID,
    status: 'active',
    categoryId: CATEGORY_ID,
    title: 'iPhone 13, 128 GB',
    description: 'Used for one year, no scratches, battery health 90 percent.',
    condition: 'good',
    purchaseYear: 2023,
    reasonForSelling: 'Upgraded to a new phone',
    details: { brand: 'apple', ram: 4 },
    pricePaise: 3_500_000,
    openToOffers: true,
    approxLocation: { lat: 12.94, lng: 77.62 },
    locality: 'Koramangala, Bengaluru',
    distanceKm: 3.2,
    photos: [1, 2, 3].map((n) => ({
      id: uuid(700 + n),
      width: 1600,
      height: 1200,
      variants: {
        thumb: variant(n, 'thumb', 200),
        medium: variant(n, 'medium', 800),
        large: variant(n, 'large', 1600),
      },
    })),
    video: {
      id: uuid(800),
      playbackId: 'playback-1',
      durationSeconds: 8,
      streamUrl: 'https://stream.test/playback-1.m3u8',
      thumbnailUrl: 'https://image.test/playback-1/thumbnail.jpg',
    },
    seller: {
      id: SELLER_ID,
      displayName: 'Ravi',
      avatarUrl: null,
      memberSince: '2026-06-01T00:00:00.000Z',
      verified: true,
      trust: {
        score: null,
        isNew: true,
        badges: ['new', 'phone_verified'],
        ratingAvg: null,
        ratingCount: 0,
        completedSales: 0,
        responseTime: 'within_hour',
      },
    },
    publishedAt: '2026-12-19T10:00:00.000Z',
    ...overrides,
  };
}

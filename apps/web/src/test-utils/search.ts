// Test helper: search results, feed cards and public listings as the API returns them.
import type {
  ListingCard,
  ListingSearchFacets,
  ListingSearchResult,
  PublicListing,
} from '@bholtav/validation';
import { LEAF_ID, mediaId } from './listings';

export const SELLER_ID = '0193b3a0-7c1e-7d2a-9f00-00000000e001';
export const PUBLIC_LISTING_ID = '0193b3a0-7c1e-7d2a-9f00-00000000d001';

let cardCounter = 0;

/** A card with a fresh ID (`…0000000b0001` style) unless one is given. */
export function makeCard(overrides: Partial<ListingCard> = {}): ListingCard {
  cardCounter += 1;
  return {
    id: mediaId(0xb0000 + cardCounter),
    categoryId: LEAF_ID,
    title: 'iPhone 13, 128 GB',
    pricePaise: 3_500_000,
    openToOffers: true,
    condition: 'good',
    coverPhoto: { url: 'https://cdn.test/images/cover/medium.webp', width: 800, height: 600 },
    photoCount: 4,
    hasVideo: true,
    locality: 'Koramangala, Bengaluru',
    approxLocation: { lat: 12.97, lng: 77.59 },
    distanceKm: 2.4,
    sellerVerified: true,
    publishedAt: '2026-12-19T10:00:00.000Z',
    ...overrides,
  };
}

export function makeFacets(overrides: Partial<ListingSearchFacets> = {}): ListingSearchFacets {
  return {
    categories: [],
    conditions: [
      { value: 'good', count: 7 },
      { value: 'new', count: 2 },
    ],
    postedWithin: [{ value: '7d', count: 5 }],
    price: { min: 100_000, max: 5_000_000 },
    verified: { count: 6 },
    attributes: [],
    ...overrides,
  };
}

export function makeSearchResult(
  overrides: Partial<ListingSearchResult> = {},
): ListingSearchResult {
  const items = overrides.items ?? [makeCard()];
  return {
    items,
    nextCursor: null,
    total: { value: items.length, exact: true },
    sort: 'newest',
    facets: makeFacets(),
    ...overrides,
  };
}

const photo = (n: number) => {
  const id = mediaId(0xc000 + n);
  const variant = (size: number) => ({
    url: `https://cdn.test/images/${id}/${String(size)}.webp`,
    width: size,
    height: (size * 3) / 4,
  });
  return {
    id,
    width: 1600,
    height: 1200,
    variants: { thumb: variant(200), medium: variant(800), large: variant(1600) },
  };
};

export function makePublicListing(overrides: Partial<PublicListing> = {}): PublicListing {
  return {
    id: PUBLIC_LISTING_ID,
    status: 'active',
    categoryId: LEAF_ID,
    title: 'iPhone 13, 128 GB',
    description: 'Blue, always in a case, battery health 91%, with the original box.',
    condition: 'good',
    purchaseYear: 2022,
    reasonForSelling: 'Upgraded to a new phone',
    details: { brand: 'apple', ram: 4 },
    pricePaise: 3_500_000,
    openToOffers: true,
    approxLocation: { lat: 12.97, lng: 77.59 },
    locality: 'Koramangala, Bengaluru',
    distanceKm: 3.2,
    photos: [photo(1), photo(2), photo(3)],
    video: {
      id: mediaId(0xd001),
      playbackId: 'playback-1',
      durationSeconds: 8,
      streamUrl: 'https://stream.test/playback-1.m3u8',
      thumbnailUrl: 'https://image.test/playback-1/thumbnail.webp',
    },
    seller: {
      id: SELLER_ID,
      displayName: 'Ravi',
      avatarUrl: null,
      memberSince: '2026-01-15T00:00:00.000Z',
      verified: true,
      trust: {
        score: null,
        isNew: true,
        badges: ['new', 'phone_verified'],
        ratingAvg: null,
        ratingCount: 0,
        completedSales: 0,
        responseTime: null,
      },
    },
    publishedAt: '2026-12-18T09:00:00.000Z',
    ...overrides,
  };
}

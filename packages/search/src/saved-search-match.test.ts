import { describe, expect, it } from 'vitest';
import type { ListingSearchDocument } from './listing-document.js';
import { buildListingMatchQuery } from './listing-query.js';
import {
  buildSavedSearchPercolateBody,
  listingMatchParamsSchema,
  parseSavedSearchPercolateResponse,
  SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
  toSavedSearchDocument,
} from './saved-search-match.js';

const SEARCH_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const USER_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71';
const CATEGORY_ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f72';

const document: ListingSearchDocument = {
  id: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f73',
  sellerId: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f74',
  status: 'active',
  categoryId: CATEGORY_ID,
  categoryIds: [CATEGORY_ID],
  title: 'Teak sofa',
  description: 'Three seater teak sofa in good condition.',
  condition: 'good',
  purchaseYear: null,
  pricePaise: 1_500_000,
  openToOffers: true,
  approxLocation: { lat: 19.08, lon: 72.88 },
  locality: null,
  attributes: [],
  attributeText: [],
  coverPhoto: null,
  photoCount: 3,
  hasVideo: true,
  sellerTrustScore: null,
  sellerVerified: true,
  sellerMemberSince: '2026-01-01T00:00:00.000Z',
  sitemapShard: 0x73,
  createdAt: '2026-12-20T10:00:00.000Z',
  publishedAt: '2026-12-20T10:00:00.000Z',
  expiresAt: '2027-01-19T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

describe('listingMatchParamsSchema', () => {
  it('reads stored match params', () => {
    const stored = {
      text: 'sofa',
      categoryId: CATEGORY_ID,
      attributes: [
        { key: 'material', values: ['teak'] },
        { key: 'seats', min: 3 },
      ],
      priceMax: 2_000_000,
      conditions: ['good'],
      verifiedOnly: false,
      origin: { lat: 19.08, lng: 72.88 },
      radiusKm: 10,
    };
    expect(listingMatchParamsSchema.parse(stored)).toEqual(stored);
    expect(listingMatchParamsSchema.parse({})).toEqual({});
  });

  it('refuses malformed params', () => {
    expect(listingMatchParamsSchema.safeParse({ categoryId: 'mobiles' }).success).toBe(false);
    expect(listingMatchParamsSchema.safeParse({ origin: { lat: 91, lng: 0 } }).success).toBe(false);
    expect(listingMatchParamsSchema.safeParse({ priceMin: -1 }).success).toBe(false);
  });
});

describe('toSavedSearchDocument', () => {
  it('stores the match query with the search and its owner', () => {
    const params = { text: 'sofa', categoryId: CATEGORY_ID };
    expect(toSavedSearchDocument({ savedSearchId: SEARCH_ID, userId: USER_ID, params })).toEqual({
      query: buildListingMatchQuery(params),
      savedSearchId: SEARCH_ID,
      userId: USER_ID,
    });
  });
});

describe('buildSavedSearchPercolateBody', () => {
  it('percolates the listing, leaves out the seller and pages by saved search ID', () => {
    const body = buildSavedSearchPercolateBody(document);
    expect(body).toEqual({
      query: {
        bool: {
          filter: [{ percolate: { field: 'query', document } }],
          must_not: [{ term: { userId: document.sellerId } }],
        },
      },
      sort: [{ savedSearchId: { order: 'asc' } }],
      size: SAVED_SEARCH_PERCOLATE_PAGE_SIZE,
      _source: { includes: ['savedSearchId', 'userId'] },
      track_total_hits: false,
    });
    expect(
      buildSavedSearchPercolateBody(document, { size: 2, searchAfter: SEARCH_ID }),
    ).toMatchObject({ size: 2, search_after: [SEARCH_ID] });
  });
});

describe('parseSavedSearchPercolateResponse', () => {
  it('reads the matched searches and skips malformed hits', () => {
    expect(
      parseSavedSearchPercolateResponse({
        hits: {
          hits: [
            { _source: { savedSearchId: SEARCH_ID, userId: USER_ID } },
            { _source: { savedSearchId: 1 } },
            null,
          ],
        },
      }),
    ).toEqual([{ savedSearchId: SEARCH_ID, userId: USER_ID }]);
    expect(parseSavedSearchPercolateResponse({})).toEqual([]);
    expect(parseSavedSearchPercolateResponse(null)).toEqual([]);
  });
});

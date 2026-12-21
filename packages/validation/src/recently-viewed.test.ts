import { describe, expect, it } from 'vitest';
import {
  RECENTLY_VIEWED_LIMIT,
  recentlyViewedCreateSchema,
  recentlyViewedListSchema,
} from './recently-viewed.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';

describe('recentlyViewedCreateSchema', () => {
  it('takes one listing ID', () => {
    expect(recentlyViewedCreateSchema.parse({ listingId: ID })).toEqual({ listingId: ID });
    expect(recentlyViewedCreateSchema.safeParse({ listingId: 'x' }).success).toBe(false);
    expect(recentlyViewedCreateSchema.safeParse({ listingId: ID, userId: ID }).success).toBe(false);
  });
});

describe('recentlyViewedListSchema', () => {
  it('holds at most RECENTLY_VIEWED_LIMIT items', () => {
    const item = {
      listing: {
        id: ID,
        title: 'Table',
        status: 'sold',
        pricePaise: 100_000,
        openToOffers: false,
        condition: 'fair',
        coverPhoto: null,
        locality: null,
        publishedAt: '2026-12-20T10:00:00.000Z',
      },
      viewedAt: '2026-12-21T10:00:00.000Z',
    };
    expect(recentlyViewedListSchema.parse({ items: [item] }).items).toHaveLength(1);
    expect(
      recentlyViewedListSchema.safeParse({
        items: Array.from({ length: RECENTLY_VIEWED_LIMIT + 1 }, () => item),
      }).success,
    ).toBe(false);
  });
});

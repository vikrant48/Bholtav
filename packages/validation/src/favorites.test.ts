import { describe, expect, it } from 'vitest';
import {
  favoriteSchema,
  favoriteStatusQuerySchema,
  MAX_FAVORITE_STATUS_IDS,
  savedListingSchema,
} from './favorites.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';
const OTHER = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f71';

const publicListing = {
  id: ID,
  title: 'Teak dining table',
  status: 'active',
  pricePaise: 1_500_000,
  openToOffers: true,
  condition: 'good',
  coverPhoto: { url: 'https://cdn.example.com/images/a/medium.webp', width: 800, height: 600 },
  locality: 'Andheri West',
  publishedAt: '2026-12-20T10:00:00.000Z',
} as const;

const unavailable = {
  id: ID,
  title: 'Teak dining table',
  status: 'unavailable',
  pricePaise: null,
  openToOffers: null,
  condition: null,
  coverPhoto: null,
  locality: null,
  publishedAt: null,
} as const;

describe('savedListingSchema', () => {
  it('accepts a public listing and an unavailable one', () => {
    expect(savedListingSchema.parse(publicListing)).toEqual(publicListing);
    expect(savedListingSchema.parse(unavailable)).toEqual(unavailable);
  });

  it('never carries details of an unavailable listing', () => {
    expect(savedListingSchema.safeParse({ ...unavailable, pricePaise: 100 }).success).toBe(false);
    expect(savedListingSchema.safeParse({ ...unavailable, locality: 'Pune' }).success).toBe(false);
  });

  it('needs price, condition and date for a public listing', () => {
    expect(savedListingSchema.safeParse({ ...publicListing, pricePaise: null }).success).toBe(
      false,
    );
    expect(savedListingSchema.safeParse({ ...publicListing, publishedAt: null }).success).toBe(
      false,
    );
    expect(savedListingSchema.safeParse({ ...publicListing, status: 'draft' }).success).toBe(false);
  });

  it('drops anything not in the schema (private fields)', () => {
    const parsed = savedListingSchema.parse({
      ...publicListing,
      minPricePaise: 100,
      location: { lat: 1, lng: 2 },
    });
    expect(parsed).not.toHaveProperty('minPricePaise');
    expect(parsed).not.toHaveProperty('location');
  });
});

describe('favoriteSchema', () => {
  it('parses a favourite', () => {
    const favorite = {
      listing: publicListing,
      savedAt: '2026-12-20T11:00:00.000Z',
      priceAtSavePaise: 1_800_000,
      priceDropped: true,
    };
    expect(favoriteSchema.parse(favorite)).toEqual(favorite);
  });
});

describe('favoriteStatusQuerySchema', () => {
  it('reads a comma-separated or repeated list, without duplicates', () => {
    expect(favoriteStatusQuerySchema.parse({ ids: `${ID}, ${OTHER},${ID}` }).ids).toEqual([
      ID,
      OTHER,
    ]);
    expect(favoriteStatusQuerySchema.parse({ ids: [ID, OTHER] }).ids).toEqual([ID, OTHER]);
    expect(favoriteStatusQuerySchema.parse({ ids: ID.toUpperCase() }).ids).toEqual([ID]);
  });

  it('refuses no IDs, bad IDs and too many', () => {
    expect(favoriteStatusQuerySchema.safeParse({}).success).toBe(false);
    expect(favoriteStatusQuerySchema.safeParse({ ids: '' }).success).toBe(false);
    expect(favoriteStatusQuerySchema.safeParse({ ids: 'abc' }).success).toBe(false);
    const many = Array.from(
      { length: MAX_FAVORITE_STATUS_IDS + 1 },
      (_, index) => `0193f5a2-7c1e-7d40-9a51-${index.toString(16).padStart(12, '0')}`,
    );
    expect(favoriteStatusQuerySchema.safeParse({ ids: many.join(',') }).success).toBe(false);
    expect(
      favoriteStatusQuerySchema.safeParse({ ids: many.slice(0, MAX_FAVORITE_STATUS_IDS) }).success,
    ).toBe(true);
  });
});

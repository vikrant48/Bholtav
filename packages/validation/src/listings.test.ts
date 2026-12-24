import { describe, expect, it } from 'vitest';
import {
  listingPublishRequirementsSchema,
  myListingsQuerySchema,
  publicListingQuerySchema,
  publicListingSchema,
  writeListingSchema,
} from './listings.js';

const uuid = (n: number) => `0193b3a0-7c1e-7d2a-9f00-${String(n).padStart(12, '0')}`;

function messages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((issue) => issue.message) ?? [];
}

describe('writeListingSchema', () => {
  it('accepts an empty draft and keeps left-out fields undefined', () => {
    expect(writeListingSchema.parse({})).toEqual({});
  });

  it('trims text and turns blank text into null', () => {
    expect(
      writeListingSchema.parse({ title: '  iPhone 13  ', description: '   ', locality: ' ' }),
    ).toEqual({ title: 'iPhone 13', description: null, locality: null });
  });

  it('refuses unknown fields (no mass assignment of status, seller, views, ...)', () => {
    for (const field of ['status', 'sellerId', 'viewCount', 'approxLocation', 'expiresAt']) {
      expect(writeListingSchema.safeParse({ [field]: 'x' }).success).toBe(false);
    }
  });

  it('checks prices, the hidden minimum and the purchase year', () => {
    expect(messages(writeListingSchema.safeParse({ pricePaise: 12_345 }))).toEqual([
      'validation.price.not_whole_rupees',
    ]);
    expect(
      messages(writeListingSchema.safeParse({ pricePaise: 10_000_00, minPricePaise: 20_000_00 })),
    ).toEqual(['validation.listing.min_price_above_price']);
    expect(messages(writeListingSchema.safeParse({ purchaseYear: 1900 }))).toEqual([
      'validation.listing.purchase_year_invalid',
    ]);
    expect(messages(writeListingSchema.safeParse({ purchaseYear: 3000 }))).toEqual([
      'validation.listing.purchase_year_invalid',
    ]);
  });

  it('limits photos to 10 distinct IDs', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => uuid(i));
    expect(messages(writeListingSchema.safeParse({ photoIds: eleven }))).toContain(
      'validation.listing.photos_too_many',
    );
    expect(messages(writeListingSchema.safeParse({ photoIds: [uuid(1), uuid(1)] }))).toEqual([
      'validation.listing.photos_duplicate',
    ]);
  });

  it('bounds the category details it passes on', () => {
    const many = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`k${String(i)}`, 1]));
    expect(messages(writeListingSchema.safeParse({ details: many }))).toEqual([
      'validation.listing.details_invalid',
    ]);
    expect(writeListingSchema.safeParse({ details: [] }).success).toBe(false);
  });
});

describe('listingPublishRequirementsSchema', () => {
  const complete = {
    categoryId: uuid(1),
    title: 'iPhone 13, 128 GB',
    description: 'Used for a year, no scratches, with box and bill.',
    condition: 'good',
    pricePaise: 40_000_00,
    minPricePaise: null,
    location: { lat: 19.07, lng: 72.87 },
    photoIds: [uuid(2), uuid(3), uuid(4)],
    videoId: uuid(5),
  };

  it('accepts a complete listing', () => {
    expect(listingPublishRequirementsSchema.safeParse(complete).success).toBe(true);
  });

  it('names every missing field (stored nulls count as missing)', () => {
    const result = listingPublishRequirementsSchema.safeParse({
      categoryId: null,
      title: null,
      description: null,
      condition: null,
      pricePaise: null,
      minPricePaise: null,
      location: null,
      photoIds: [],
      videoId: null,
    });
    expect(messages(result).sort()).toEqual(
      [
        'validation.listing.category_required',
        'validation.listing.title_required',
        'validation.listing.description_required',
        'validation.listing.condition_required',
        'validation.price.required',
        'validation.listing.location_required',
        'validation.listing.photos_too_few',
        'validation.listing.video_required',
      ].sort(),
    );
  });

  it('needs 3 photos, a long enough title and description, and min price ≤ price', () => {
    const result = listingPublishRequirementsSchema.safeParse({
      ...complete,
      title: 'Hi',
      description: 'Too short',
      photoIds: [uuid(2), uuid(3)],
      minPricePaise: 50_000_00,
    });
    expect(messages(result).sort()).toEqual(
      [
        'validation.listing.title_too_short',
        'validation.listing.description_too_short',
        'validation.listing.photos_too_few',
        'validation.listing.min_price_above_price',
      ].sort(),
    );
  });
});

describe('query schemas', () => {
  it('filters my listings by any status except archived', () => {
    expect(myListingsQuerySchema.parse({ status: 'draft' })).toMatchObject({ status: 'draft' });
    expect(myListingsQuerySchema.safeParse({ status: 'archived' }).success).toBe(false);
  });

  it('takes both coordinates or neither for the distance', () => {
    expect(publicListingQuerySchema.parse({})).toEqual({});
    expect(publicListingQuerySchema.parse({ lat: '19.07', lng: '72.87' })).toEqual({
      lat: 19.07,
      lng: 72.87,
    });
    expect(publicListingQuerySchema.safeParse({ lat: '19.07' }).success).toBe(false);
  });
});

describe('publicListingSchema', () => {
  it('has no private fields', () => {
    const keys = Object.keys(publicListingSchema.shape);
    for (const secret of ['minPricePaise', 'location', 'phone', 'viewCount', 'rejectionReason']) {
      expect(keys).not.toContain(secret);
    }
    expect(Object.keys(publicListingSchema.shape.seller.shape)).toEqual([
      'id',
      'displayName',
      'avatarUrl',
      'memberSince',
      'verified',
      'trust',
    ]);
  });
});

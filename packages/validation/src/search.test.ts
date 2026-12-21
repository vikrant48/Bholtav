import { describe, expect, it } from 'vitest';
import { ValidationMessage } from './messages.js';
import {
  homeFeedQuerySchema,
  listingSearchQuerySchema,
  MAX_SEARCH_TEXT_LENGTH,
  toListingSearchParams,
} from './search.js';

function issues(input: Record<string, unknown>): { message: string; path: string }[] {
  const result = listingSearchQuerySchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => ({ message: issue.message, path: issue.path.join('.') }));
}

describe('listingSearchQuerySchema', () => {
  it('applies defaults: newest without text, relevance with text', () => {
    expect(listingSearchQuerySchema.parse({})).toEqual({
      q: undefined,
      category: undefined,
      conditions: [],
      priceMin: undefined,
      priceMax: undefined,
      location: undefined,
      radiusKm: undefined,
      postedWithin: undefined,
      verifiedOnly: false,
      sort: 'newest',
      attributes: [],
      cursor: undefined,
      limit: 20,
    });
    expect(listingSearchQuerySchema.parse({ q: '  samsung   mobile ' })).toMatchObject({
      q: 'samsung mobile',
      sort: 'relevance',
    });
    expect(listingSearchQuerySchema.parse({ q: '   ' }).q).toBeUndefined();
  });

  it('parses every filter', () => {
    const query = listingSearchQuerySchema.parse({
      q: 'मोबाइल',
      category: 'mobiles',
      condition: ['new,like_new', 'good'],
      priceMin: '500000',
      priceMax: '2000000',
      lat: '28.61',
      lng: '77.2',
      radiusKm: '10',
      postedWithin: '7d',
      verified: 'true',
      sort: 'nearest',
      'attr.brand': 'samsung,apple',
      'attr.ramGb.min': '4',
      'attr.ramGb.max': '12',
      'attr.dualSim': 'true',
      utm_source: 'whatsapp',
      limit: '50',
    });
    expect(query).toMatchObject({
      q: 'मोबाइल',
      category: 'mobiles',
      conditions: ['new', 'like_new', 'good'],
      priceMin: 500_000,
      priceMax: 2_000_000,
      location: { lat: 28.61, lng: 77.2 },
      radiusKm: 10,
      postedWithin: '7d',
      verifiedOnly: true,
      sort: 'nearest',
      limit: 50,
      attributes: [
        { key: 'brand', values: ['samsung', 'apple'] },
        { key: 'dualSim', values: ['true'] },
        { key: 'ramGb', min: 4, max: 12 },
      ],
    });
  });

  it('round-trips through toListingSearchParams', () => {
    const query = listingSearchQuerySchema.parse({
      q: 'sofa',
      category: 'furniture',
      condition: 'good',
      lat: '19.1',
      lng: '72.8',
      radiusKm: '5',
      sort: 'price_asc',
      'attr.material': 'wood',
      'attr.seats.min': '3',
    });
    expect(listingSearchQuerySchema.parse(toListingSearchParams(query))).toEqual(query);
  });

  it('needs a position for a radius or the nearest sort, and both coordinates', () => {
    expect(issues({ radiusKm: '10' })).toContainEqual({
      message: ValidationMessage.SearchLocationRequired,
      path: 'radiusKm',
    });
    expect(issues({ sort: 'nearest' })).toContainEqual({
      message: ValidationMessage.SearchLocationRequired,
      path: 'sort',
    });
    expect(issues({ lat: '28.6' })).toContainEqual({
      message: ValidationMessage.Invalid,
      path: 'lng',
    });
    expect(issues({ lat: '28.6', lng: '77.2', radiusKm: '0' })[0]?.message).toBe(
      ValidationMessage.SearchRadiusInvalid,
    );
    expect(issues({ lat: '28.6', lng: '77.2', radiusKm: '501' })[0]?.message).toBe(
      ValidationMessage.SearchRadiusInvalid,
    );
  });

  it('rejects bad prices, text, sorts and limits', () => {
    expect(issues({ priceMin: '900', priceMax: '100' })).toContainEqual({
      message: ValidationMessage.SearchPriceRangeInvalid,
      path: 'priceMin',
    });
    expect(issues({ priceMin: '-1' })[0]?.message).toBe(ValidationMessage.PriceInvalid);
    expect(issues({ priceMin: '1e5' })[0]?.message).toBe(ValidationMessage.PriceInvalid);
    expect(issues({ q: 'x'.repeat(MAX_SEARCH_TEXT_LENGTH + 1) })[0]?.message).toBe(
      ValidationMessage.SearchTextTooLong,
    );
    expect(issues({ sort: 'cheapest' })[0]?.message).toBe(ValidationMessage.EnumInvalid);
    expect(issues({ condition: 'mint' })[0]?.message).toBe(ValidationMessage.EnumInvalid);
    expect(issues({ limit: '51' })[0]?.message).toBe(ValidationMessage.PageLimitOutOfRange);
  });

  it('checks category field filters', () => {
    expect(issues({ 'attr.brand': 'samsung' })).toContainEqual({
      message: ValidationMessage.SearchCategoryRequired,
      path: 'category',
    });
    for (const [param, value] of [
      ['attr.Brand', 'samsung'],
      ['attr.brand', 'Samsung Galaxy'],
      ['attr.brand', ''],
      ['attr.ramGb.min', 'four'],
      ['attr.ramGb.avg', '4'],
      ['attr.a.b.c', '4'],
    ] as const) {
      expect(issues({ category: 'mobiles', [param]: value }), param).toContainEqual({
        message: ValidationMessage.SearchAttributeFilterInvalid,
        path: param,
      });
    }
    expect(
      issues({ category: 'mobiles', 'attr.ramGb.min': '8', 'attr.ramGb.max': '4' }),
    ).toContainEqual({
      message: ValidationMessage.SearchAttributeFilterInvalid,
      path: 'attr.ramGb.min',
    });
    const tooMany = Object.fromEntries(
      Array.from({ length: 11 }, (_, index) => [`attr.field${String(index)}`, 'yes']),
    );
    expect(issues({ category: 'mobiles', ...tooMany })).toContainEqual({
      message: ValidationMessage.SearchAttributeFilterInvalid,
      path: 'attr.',
    });
  });
});

describe('homeFeedQuerySchema', () => {
  it('takes an optional position (both or neither) and a section size', () => {
    expect(homeFeedQuerySchema.parse({})).toEqual({ limit: 10 });
    expect(homeFeedQuerySchema.parse({ lat: '19.07', lng: '72.87', limit: '20' })).toEqual({
      lat: 19.07,
      lng: 72.87,
      limit: 20,
    });
    expect(homeFeedQuerySchema.safeParse({ lat: '19.07' }).success).toBe(false);
    expect(homeFeedQuerySchema.safeParse({ limit: '21' }).success).toBe(false);
  });
});

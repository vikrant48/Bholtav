import type { ListingCardSource } from '@bholtav/search';
import {
  type AttributeDefinition,
  attributeSchemaSchema,
  ValidationMessage,
} from '@bholtav/validation';
import { BadRequestException } from '@nestjs/common';
import { stableJson } from './search.cache.js';
import {
  facetAttributesOf,
  resolveAttributeFilters,
  roundOrigin,
  toListingCard,
} from './listing-search.service.js';

const label = (en: string) => ({ en });

const fields: AttributeDefinition[] = attributeSchemaSchema.parse([
  {
    key: 'brand',
    type: 'select',
    label: label('Brand'),
    filterable: true,
    options: [
      { value: 'samsung', label: label('Samsung') },
      { value: 'apple', label: label('Apple') },
    ],
  },
  { key: 'ramGb', type: 'integer', label: label('RAM'), filterable: true },
  { key: 'dualSim', type: 'boolean', label: label('Dual SIM'), filterable: true },
  { key: 'model', type: 'text', label: label('Model') },
  {
    key: 'colour',
    type: 'select',
    label: label('Colour'),
    filterable: false,
    options: [
      { value: 'black', label: label('Black') },
      { value: 'white', label: label('White') },
    ],
  },
]);

function issuesOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { issues: unknown }).issues;
    }
    throw error;
  }
  throw new Error('expected a validation error');
}

describe('resolveAttributeFilters', () => {
  it('accepts filters that match the category fields', () => {
    expect(
      resolveAttributeFilters(
        [
          { key: 'brand', values: ['samsung', 'apple'] },
          { key: 'ramGb', min: 4, max: 8 },
          { key: 'dualSim', values: ['true'] },
        ],
        fields,
      ),
    ).toEqual([
      { key: 'brand', values: ['samsung', 'apple'] },
      { key: 'ramGb', min: 4, max: 8 },
      { key: 'dualSim', values: ['true'] },
    ]);
  });

  it('rejects unknown, free-text, non-filterable and mistyped filters at the parameter', () => {
    expect(
      issuesOf(() =>
        resolveAttributeFilters(
          [
            { key: 'unknown', values: ['x'] },
            { key: 'model', values: ['s21'] },
            { key: 'colour', values: ['black'] },
            { key: 'brand', values: ['nokia'] },
            { key: 'brand', min: 1 },
            { key: 'ramGb', values: ['4'] },
            { key: 'dualSim', values: ['yes'] },
          ],
          fields,
        ),
      ),
    ).toEqual(
      ['unknown', 'model', 'colour', 'brand', 'brand', 'ramGb', 'dualSim'].map((key) => ({
        path: [`attr.${key}`],
        message: ValidationMessage.SearchAttributeFilterInvalid,
      })),
    );
  });
});

describe('facetAttributesOf', () => {
  it('counts choices and yes/no fields, and ranges for numbers', () => {
    expect(facetAttributesOf(fields)).toEqual([
      { key: 'brand', kind: 'choice' },
      { key: 'ramGb', kind: 'range' },
      { key: 'dualSim', kind: 'choice' },
    ]);
  });
});

describe('roundOrigin', () => {
  it('rounds to ~1 km', () => {
    expect(roundOrigin({ lat: 19.13642, lng: 72.82961 })).toEqual({ lat: 19.14, lng: 72.83 });
  });
});

describe('toListingCard', () => {
  const source: ListingCardSource = {
    id: '01900000-0000-7000-8000-000000000001',
    sellerId: '01900000-0000-7000-8000-000000000002',
    categoryId: '01900000-0000-7000-8000-000000000003',
    title: 'Sofa',
    pricePaise: 500_000,
    openToOffers: true,
    condition: 'good',
    coverPhoto: null,
    photoCount: 3,
    hasVideo: true,
    locality: 'Bandra',
    approxLocation: { lat: 19.06, lon: 72.83 },
    sellerVerified: true,
    publishedAt: '2026-12-01T00:00:00.000Z',
  };

  it('maps the index fields, without the seller ID, and measures the distance', () => {
    const card = toListingCard(source, { lat: 19.07, lng: 72.83 });
    expect(card).toMatchObject({ approxLocation: { lat: 19.06, lng: 72.83 }, distanceKm: 1.1 });
    expect(card).not.toHaveProperty('sellerId');
    expect(toListingCard(source, undefined).distanceKm).toBeNull();
  });
});

describe('stableJson', () => {
  it('gives the same text for the same request whatever the key order', () => {
    expect(stableJson({ b: 1, a: { d: [2, 1], c: undefined } })).toBe(
      stableJson({ a: { d: [2, 1] }, b: 1 }),
    );
  });
});

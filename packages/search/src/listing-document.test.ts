import type { AttributeDefinition } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import {
  attributeEntries,
  type ListingIndexSource,
  toListingSearchDocument,
} from './listing-document.js';

const fields: AttributeDefinition[] = [
  {
    key: 'brand',
    type: 'select',
    label: { en: 'Brand' },
    required: true,
    filterable: true,
    options: [
      { value: 'samsung', label: { en: 'Samsung', hi: 'सैमसंग' } },
      { value: 'apple', label: { en: 'Apple' } },
    ],
  },
  {
    key: 'features',
    type: 'multiselect',
    label: { en: 'Features' },
    required: false,
    filterable: true,
    options: [
      { value: 'dual_sim', label: { en: 'Dual SIM' } },
      { value: 'nfc', label: { en: 'NFC' } },
    ],
  },
  { key: 'ramGb', type: 'integer', label: { en: 'RAM' }, required: true, filterable: true },
  {
    key: 'year',
    type: 'year',
    label: { en: 'Year' },
    required: false,
    filterable: false,
    min: 2000,
  },
  { key: 'boxed', type: 'boolean', label: { en: 'Box' }, required: false, filterable: true },
  { key: 'model', type: 'text', label: { en: 'Model' }, required: false, filterable: false },
];

const now = new Date('2026-12-20T10:00:00Z');

function source(values: Partial<ListingIndexSource> = {}): ListingIndexSource {
  return {
    id: '01900000-0000-7000-8000-000000000001',
    sellerId: '01900000-0000-7000-8000-0000000000aa',
    status: 'active',
    sellerStatus: 'active',
    sellerMemberSince: now,
    sellerTrustScore: null,
    sellerVerified: true,
    categoryId: '01900000-0000-7000-8000-0000000000c2',
    categoryParentId: '01900000-0000-7000-8000-0000000000c1',
    categoryFields: fields,
    title: 'Samsung Galaxy S21',
    description: 'Good phone, 8 GB RAM, with box and charger.',
    condition: 'good',
    purchaseYear: 2022,
    details: {
      brand: 'samsung',
      features: ['dual_sim', 'nfc'],
      ramGb: 8,
      boxed: true,
      model: 'S21',
    },
    pricePaise: 2_500_000,
    openToOffers: true,
    approxLocation: { lat: 19.14, lng: 72.83 },
    locality: 'Andheri West',
    coverPhoto: { url: 'https://cdn.example.test/images/x/thumb.webp', width: 200, height: 150 },
    photoCount: 4,
    hasVideo: true,
    createdAt: now,
    publishedAt: now,
    expiresAt: new Date('2027-01-19T10:00:00Z'),
    updatedAt: now,
    ...values,
  };
}

describe('toListingSearchDocument', () => {
  it('builds the document from the public fields only', () => {
    const document = toListingSearchDocument(source());
    expect(document).toMatchObject({
      status: 'active',
      categoryIds: ['01900000-0000-7000-8000-0000000000c2', '01900000-0000-7000-8000-0000000000c1'],
      approxLocation: { lat: 19.14, lon: 72.83 },
      pricePaise: 2_500_000,
      publishedAt: now.toISOString(),
      sellerTrustScore: null,
      sitemapShard: 1,
    });
    // Nothing private: the source type has no exact location or minimum price, and the document
    // has exactly the mapped fields.
    expect(Object.keys(document ?? {}).sort()).toEqual(
      [
        'approxLocation',
        'attributeText',
        'attributes',
        'categoryId',
        'categoryIds',
        'condition',
        'coverPhoto',
        'createdAt',
        'description',
        'expiresAt',
        'hasVideo',
        'id',
        'locality',
        'openToOffers',
        'photoCount',
        'pricePaise',
        'publishedAt',
        'purchaseYear',
        'sellerId',
        'sellerMemberSince',
        'sellerTrustScore',
        'sellerVerified',
        'sitemapShard',
        'status',
        'title',
        'updatedAt',
      ].sort(),
    );
  });

  it('leaves out listings that are not active or whose seller is not active', () => {
    for (const status of [
      'draft',
      'pending_review',
      'rejected',
      'reserved',
      'sold',
      'expired',
      'archived',
      'removed',
    ]) {
      expect(toListingSearchDocument(source({ status })), status).toBeNull();
    }
    expect(toListingSearchDocument(source({ sellerStatus: 'suspended' }))).toBeNull();
    expect(toListingSearchDocument(source({ sellerStatus: 'deleted' }))).toBeNull();
    expect(toListingSearchDocument(source({ approxLocation: null }))).toBeNull();
  });

  it('uses only the leaf category when there is no parent', () => {
    expect(toListingSearchDocument(source({ categoryParentId: null }))?.categoryIds).toEqual([
      '01900000-0000-7000-8000-0000000000c2',
    ]);
  });
});

describe('attributeEntries', () => {
  it('indexes filterable fields and collects searchable words', () => {
    const { attributes, attributeText } = attributeEntries(fields, source().details);
    expect(attributes).toEqual([
      { key: 'brand', value: 'samsung' },
      { key: 'features', value: 'dual_sim' },
      { key: 'features', value: 'nfc' },
      { key: 'ramGb', number: 8 },
      { key: 'boxed', value: 'true' },
    ]);
    expect(attributeText).toEqual(['Samsung', 'सैमसंग', 'Dual SIM', 'NFC', 'S21']);
  });

  it('skips values that do not fit the field', () => {
    const { attributes, attributeText } = attributeEntries(fields, {
      brand: 'nokia',
      ramGb: '8',
      boxed: 'yes',
      unknown: 'x',
    });
    expect(attributes).toEqual([]);
    expect(attributeText).toEqual([]);
  });
});

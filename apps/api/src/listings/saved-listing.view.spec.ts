import type { Media as MediaRow } from '@bholtav/db';
import { savedListingSchema } from '@bholtav/validation';
import { isPublicListing, type SavedListingRecord, toSavedListing } from './saved-listing.view.js';

const BASE = 'https://cdn.example.test/media';

const record: SavedListingRecord = {
  id: '0193f1a2-0000-7000-8000-000000000001',
  sellerId: '0193f1a2-0000-7000-8000-0000000000aa',
  status: 'active',
  title: 'Teak dining table',
  pricePaise: 1_500_000,
  openToOffers: true,
  condition: 'good',
  locality: 'Andheri West',
  publishedAt: new Date('2026-12-01T10:00:00.000Z'),
  sellerStatus: 'active',
};

const cover = {
  id: 'cover',
  status: 'ready',
  variants: {
    thumb: { key: 'images/c/thumb.webp', width: 200, height: 150 },
    medium: { key: 'images/c/medium.webp', width: 600, height: 450 },
    large: { key: 'images/c/large.webp', width: 1200, height: 900 },
  },
} as unknown as MediaRow;

describe('toSavedListing', () => {
  it('shows a public listing with its medium cover photo', () => {
    const listing = toSavedListing(record, cover, BASE);
    expect(listing).toEqual({
      id: record.id,
      title: 'Teak dining table',
      status: 'active',
      pricePaise: 1_500_000,
      openToOffers: true,
      condition: 'good',
      coverPhoto: { url: `${BASE}/images/c/medium.webp`, width: 600, height: 450 },
      locality: 'Andheri West',
      publishedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(savedListingSchema.safeParse(listing).success).toBe(true);
  });

  it('has no cover photo when there is no processed photo', () => {
    expect(toSavedListing(record, undefined, BASE).coverPhoto).toBeNull();
    const processing = { ...cover, status: 'processing' } as unknown as MediaRow;
    expect(toSavedListing(record, processing, BASE).coverPhoto).toBeNull();
  });

  it.each([
    ['archived', 'active'],
    ['expired', 'active'],
    ['removed', 'active'],
    ['active', 'suspended'],
    ['sold', 'deleted'],
  ] as const)(
    'shows a %s listing of a %s seller as unavailable, with ID and title only',
    (status, sellerStatus) => {
      const listing = toSavedListing({ ...record, status, sellerStatus }, cover, BASE);
      expect(listing).toEqual({
        id: record.id,
        title: 'Teak dining table',
        status: 'unavailable',
        pricePaise: null,
        openToOffers: null,
        condition: null,
        coverPhoto: null,
        locality: null,
        publishedAt: null,
      });
      expect(savedListingSchema.safeParse(listing).success).toBe(true);
    },
  );

  it('keeps reserved and sold listings public', () => {
    expect(toSavedListing({ ...record, status: 'reserved' }, cover, BASE).status).toBe('reserved');
    expect(toSavedListing({ ...record, status: 'sold' }, cover, BASE).status).toBe('sold');
  });

  it('never fails on a listing without a title', () => {
    expect(toSavedListing({ ...record, status: 'archived', title: null }, cover, BASE).title).toBe(
      '',
    );
  });
});

describe('isPublicListing', () => {
  it('needs a public status and an active seller', () => {
    expect(isPublicListing({ status: 'active', sellerStatus: 'active' })).toBe(true);
    expect(isPublicListing({ status: 'draft', sellerStatus: 'active' })).toBe(false);
    expect(isPublicListing({ status: 'active', sellerStatus: 'suspended' })).toBe(false);
  });
});

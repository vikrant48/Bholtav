import type { Listing } from '@bholtav/db';
import type { AttributeDefinition } from '@bholtav/validation';
import { type ReviewMedia, type ReviewSubject, reviewListing } from './listing-review.js';

const now = new Date('2026-12-20T10:00:00Z');
const SELLER = '01900000-0000-7000-8000-0000000000aa';

const material: AttributeDefinition = {
  key: 'material',
  type: 'select',
  label: { en: 'Material' },
  required: true,
  filterable: true,
  options: [
    { value: 'wood', label: { en: 'Wood' } },
    { value: 'fabric', label: { en: 'Fabric' } },
  ],
};

const listing: Listing = {
  id: '01900000-0000-7000-8000-000000000001',
  sellerId: SELLER,
  status: 'pending_review',
  categoryId: '01900000-0000-7000-8000-0000000000cc',
  title: 'Three seater wooden sofa',
  description: 'Solid sheesham wood sofa with cushions, used for two years.',
  condition: 'good',
  purchaseYear: 2023,
  reasonForSelling: null,
  details: { material: 'wood' },
  pricePaise: 1_200_000,
  openToOffers: true,
  minPricePaise: null,
  location: { lat: 19.13642, lng: 72.82961 },
  approxLocation: { lat: 19.14, lng: 72.83 },
  locality: null,
  viewCount: 0,
  rejectionReason: null,
  submittedAt: now,
  publishedAt: null,
  expiresAt: null,
  soldAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};

function item(index: number, values: Partial<ReviewMedia> = {}): ReviewMedia {
  return {
    id: `01900000-0000-7000-8000-00000000f00${String(index)}`,
    ownerId: SELLER,
    purpose: 'listing_photo',
    status: 'ready',
    ...values,
  };
}

function subject(values: Partial<ReviewSubject> = {}): ReviewSubject {
  return {
    listing,
    sellerStatus: 'active',
    category: {
      isActive: true,
      attributeSchema: [material],
      hasActiveChildren: false,
      parent: null,
    },
    media: [item(1), item(2), item(3), item(4, { purpose: 'listing_video' })],
    ...values,
  };
}

describe('reviewListing', () => {
  it('approves a complete listing', () => {
    expect(reviewListing(subject(), now)).toBeNull();
  });

  it('rejects listings of sellers who are not active', () => {
    expect(reviewListing(subject({ sellerStatus: 'suspended' }), now)).toBe(
      'listing.rejected.seller_inactive',
    );
    expect(reviewListing(subject({ sellerStatus: undefined }), now)).toBe(
      'listing.rejected.seller_inactive',
    );
  });

  it('rejects incomplete listings: too few photos, no video, foreign media', () => {
    expect(
      reviewListing(
        subject({ media: [item(1), item(2), item(4, { purpose: 'listing_video' })] }),
        now,
      ),
    ).toBe('listing.rejected.incomplete');
    expect(reviewListing(subject({ media: [item(1), item(2), item(3)] }), now)).toBe(
      'listing.rejected.incomplete',
    );
    expect(
      reviewListing(
        subject({
          media: [
            item(1, { ownerId: '01900000-0000-7000-8000-0000000000bb' }),
            item(2),
            item(3),
            item(4, { purpose: 'listing_video' }),
          ],
        }),
        now,
      ),
    ).toBe('listing.rejected.incomplete');
    expect(reviewListing(subject({ listing: { ...listing, title: null } }), now)).toBe(
      'listing.rejected.incomplete',
    );
  });

  it('rejects listings whose media is not ready', () => {
    expect(
      reviewListing(
        subject({
          media: [
            item(1),
            item(2),
            item(3),
            item(4, { purpose: 'listing_video', status: 'failed' }),
          ],
        }),
        now,
      ),
    ).toBe('listing.rejected.media_not_ready');
  });

  it('rejects listings in a category that takes no listings', () => {
    const category = subject().category;
    if (category === undefined) throw new Error('no category');
    for (const unavailable of [
      undefined,
      { ...category, isActive: false },
      { ...category, hasActiveChildren: true },
      { ...category, parent: { isActive: false, attributeSchema: [] } },
    ]) {
      expect(reviewListing(subject({ category: unavailable }), now)).toBe(
        'listing.rejected.category_unavailable',
      );
    }
  });

  it("checks the details against the category's fields, parent fields included", () => {
    expect(reviewListing(subject({ listing: { ...listing, details: {} } }), now)).toBe(
      'listing.rejected.details_invalid',
    );
    expect(
      reviewListing(subject({ listing: { ...listing, details: { material: 'gold' } } }), now),
    ).toBe('listing.rejected.details_invalid');
    const withParent = subject({
      category: {
        isActive: true,
        attributeSchema: [],
        hasActiveChildren: false,
        parent: { isActive: true, attributeSchema: [material] },
      },
    });
    expect(reviewListing(withParent, now)).toBeNull();
    expect(reviewListing({ ...withParent, listing: { ...listing, details: {} } }, now)).toBe(
      'listing.rejected.details_invalid',
    );
  });
});

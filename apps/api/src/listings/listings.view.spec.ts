import type { Listing, Media } from '@bholtav/db';
import { publicListingSchema } from '@bholtav/validation';
import type { PublicListingRecord } from './listings.repository.js';
import { distanceKm, toMyListing, toPublicListing } from './listings.view.js';

const BASE = 'https://cdn.example.test/media';
const now = new Date('2026-12-20T10:00:00Z');

const listing: Listing = {
  id: '01900000-0000-7000-8000-000000000001',
  sellerId: '01900000-0000-7000-8000-0000000000aa',
  status: 'active',
  categoryId: '01900000-0000-7000-8000-0000000000cc',
  title: 'Three seater wooden sofa',
  description: 'Solid sheesham wood sofa with cushions, used for two years.',
  condition: 'good',
  purchaseYear: 2023,
  reasonForSelling: null,
  details: { material: 'wood' },
  pricePaise: 1_200_000,
  openToOffers: true,
  minPricePaise: 987_654,
  location: { lat: 19.13642, lng: 72.82961 },
  approxLocation: { lat: 19.14, lng: 72.83 },
  locality: 'Andheri West, Mumbai',
  viewCount: 42,
  rejectionReason: null,
  submittedAt: now,
  publishedAt: now,
  expiresAt: new Date('2027-01-19T10:00:00Z'),
  soldAt: null,
  archivedAt: null,
  createdAt: now,
  updatedAt: now,
};

function mediaRow(values: Partial<Media>): Media {
  return {
    id: '01900000-0000-7000-8000-0000000000f1',
    ownerId: listing.sellerId,
    purpose: 'listing_photo',
    status: 'ready',
    contentType: 'image/jpeg',
    byteSize: 1000,
    storageKey: 'uploads/x',
    width: 800,
    height: 600,
    variants: {
      thumb: { key: 'images/x/thumb.webp', width: 200, height: 150 },
      medium: { key: 'images/x/medium.webp', width: 600, height: 450 },
      large: { key: 'images/x/large.webp', width: 800, height: 600 },
    },
    muxUploadId: null,
    muxAssetId: null,
    muxPlaybackId: null,
    durationSeconds: null,
    clipStartSeconds: null,
    clipEndSeconds: null,
    muxClipAssetId: null,
    failureReason: null,
    uploadExpiresAt: now,
    processedAt: now,
    deletedAt: null,
    phash: null,
    phashPart0: null,
    phashPart1: null,
    phashPart2: null,
    phashPart3: null,
    moderationStatus: null,
    nsfwConfidence: null,
    moderationLabels: null,
    moderationCheckedAt: null,
    createdAt: now,
    updatedAt: now,
    ...values,
  };
}

function record(values: Partial<PublicListingRecord> = {}): PublicListingRecord {
  return {
    listing,
    sellerStatus: 'active',
    sellerSince: now,
    sellerVerified: true,
    sellerName: 'Priya',
    sellerTrust: null,
    sellerIdVerified: false,
    sellerAvatar: null,
    media: [
      mediaRow({}),
      mediaRow({ id: '01900000-0000-7000-8000-0000000000f2', status: 'processing' }),
      mediaRow({
        id: '01900000-0000-7000-8000-0000000000f3',
        purpose: 'listing_video',
        storageKey: null,
        variants: null,
        width: null,
        height: null,
        muxPlaybackId: 'playback-1',
        durationSeconds: 7.5,
      }),
    ],
    ...values,
  };
}

describe('toPublicListing', () => {
  it('leaves out the exact location, the hidden minimum price and seller-only fields', () => {
    const view = toPublicListing(record(), BASE);
    expect(view).toBeDefined();
    const json = JSON.stringify(view);
    expect(json).not.toContain('987654');
    expect(json).not.toContain('19.13642');
    expect(json).not.toContain('72.82961');
    for (const key of ['minPricePaise', 'location', 'viewCount', 'rejectionReason', 'expiresAt']) {
      expect(view).not.toHaveProperty(key);
    }
    expect(view?.approxLocation).toEqual({ lat: 19.14, lng: 72.83 });
    // It matches the response schema exactly (the serializer would strip nothing).
    expect(publicListingSchema.parse(view)).toEqual(view);
  });

  it('shows only ready media, with public URLs', () => {
    const view = toPublicListing(record(), BASE);
    expect(view?.photos.map((photo) => photo.id)).toEqual(['01900000-0000-7000-8000-0000000000f1']);
    expect(view?.photos[0]?.variants.thumb.url).toBe(`${BASE}/images/x/thumb.webp`);
    expect(view?.video).toMatchObject({ playbackId: 'playback-1', durationSeconds: 7.5 });
  });

  it('shows the seller as new until scored, then the Trust Score and badges (Step 18)', () => {
    expect(toPublicListing(record({ sellerIdVerified: true }), BASE)?.seller.trust).toEqual({
      score: null,
      isNew: true,
      badges: ['new', 'phone_verified', 'id_verified'],
      ratingAvg: null,
      ratingCount: 0,
      completedSales: 0,
      responseTime: null,
    });
    const scored = toPublicListing(
      record({
        sellerTrust: {
          userId: listing.sellerId,
          score: 82,
          isNew: false,
          badges: ['phone_verified', 'top_rated', 'quick_responder'],
          ratingAvg: 4.8,
          ratingCount: 6,
          completedSales: 7,
          completedPurchases: 1,
          medianResponseSeconds: 900,
          respondedConversations: 9,
          upheldReports: 0,
          components: {},
          computedAt: now,
          formulaVersion: 1,
        },
      }),
      BASE,
    );
    expect(scored?.seller.trust).toEqual({
      score: 82,
      isNew: false,
      badges: ['phone_verified', 'top_rated', 'quick_responder'],
      ratingAvg: 4.8,
      ratingCount: 6,
      completedSales: 7,
      responseTime: 'within_hour',
    });
    expect(publicListingSchema.parse(scored)).toEqual(scored);
  });

  it('hides listings that are not public, and listings of sellers who are not active', () => {
    for (const status of [
      'draft',
      'pending_review',
      'rejected',
      'expired',
      'archived',
      'removed',
    ] as const) {
      expect(
        toPublicListing(record({ listing: { ...listing, status } }), BASE),
        status,
      ).toBeUndefined();
    }
    for (const status of ['active', 'reserved', 'sold'] as const) {
      expect(toPublicListing(record({ listing: { ...listing, status } }), BASE)?.status).toBe(
        status,
      );
    }
    expect(toPublicListing(record({ sellerStatus: 'suspended' }), BASE)).toBeUndefined();
    expect(toPublicListing(record({ sellerStatus: 'deleted' }), BASE)).toBeUndefined();
  });
});

describe('toMyListing', () => {
  it('gives the seller every private field', () => {
    const mine = toMyListing(listing, [], BASE);
    expect(mine).toMatchObject({
      minPricePaise: 987_654,
      location: { lat: 19.13642, lng: 72.82961 },
      viewCount: 42,
    });
  });
});

describe('distanceKm', () => {
  it('rounds to 0.1 km', () => {
    // Andheri to Bandra-Kurla Complex: about 8.7 km in a straight line.
    const km = distanceKm({ lat: 19.1364, lng: 72.8296 }, { lat: 19.0662, lng: 72.8658 });
    expect(km).toBeGreaterThan(8);
    expect(km).toBeLessThan(9);
    expect(Math.round(km * 10) / 10).toBe(km);
    expect(distanceKm({ lat: 19, lng: 72 }, { lat: 19, lng: 72 })).toBe(0);
  });
});

// Test helper: listings, media and categories as the API returns them.
import type {
  AttributeDefinition,
  CategoryDetail,
  CategoryTreeNode,
  Media,
  MyListing,
  MyListingSummary,
} from '@bholtav/api-client';

export const LISTING_ID = '0193b3a0-7c1e-7d2a-9f00-0000000000a1';
export const TOP_ID = '0193b3a0-7c1e-7d2a-9f00-0000000000c1';
export const LEAF_ID = '0193b3a0-7c1e-7d2a-9f00-0000000000c2';
export const OTHER_LEAF_ID = '0193b3a0-7c1e-7d2a-9f00-0000000000c3';

let mediaCounter = 0;

/** A media ID that is a valid UUID (`…0000000001ab` style). */
export function mediaId(n: number): string {
  return `0193b3a0-7c1e-7d2a-9f00-${n.toString(16).padStart(12, '0')}`;
}

export function makePhoto(overrides: Partial<Media> = {}): Media {
  mediaCounter += 1;
  const id = overrides.id ?? mediaId(0x1000 + mediaCounter);
  const variant = (size: number) => ({
    url: `https://cdn.test/images/${id}/${String(size)}.webp`,
    width: size,
    height: size,
  });
  return {
    id,
    purpose: 'listing_photo',
    status: 'ready',
    failureReason: null,
    image: {
      width: 1200,
      height: 1200,
      variants: { thumb: variant(200), medium: variant(800), large: variant(1600) },
    },
    video: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

export function makeVideo(overrides: Partial<Media> = {}): Media {
  mediaCounter += 1;
  return {
    id: overrides.id ?? mediaId(0x2000 + mediaCounter),
    purpose: 'listing_video',
    status: 'ready',
    failureReason: null,
    image: null,
    video: {
      playbackId: 'playback-1',
      durationSeconds: 8,
      streamUrl: 'https://stream.test/playback-1.m3u8',
      thumbnailUrl: 'https://image.test/playback-1/thumbnail.webp',
    },
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

/**
 * Not under moderation. The generated client type drops `null` from nullable enums (brief 8.20),
 * so the value the API really sends needs a cast here.
 */
const NO_MODERATION = { state: null, reason: null } as unknown as MyListing['moderation'];

export function makeListing(overrides: Partial<MyListing> = {}): MyListing {
  return {
    id: LISTING_ID,
    status: 'draft',
    categoryId: LEAF_ID,
    title: null,
    description: null,
    condition: null,
    purchaseYear: null,
    reasonForSelling: null,
    details: {},
    pricePaise: null,
    openToOffers: true,
    minPricePaise: null,
    location: null,
    approxLocation: null,
    locality: null,
    photos: [],
    video: null,
    viewCount: 0,
    rejectionReason: null,
    moderation: NO_MODERATION,
    submittedAt: null,
    publishedAt: null,
    expiresAt: null,
    soldAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

/** A listing with everything publishing needs. */
export function makeCompleteListing(overrides: Partial<MyListing> = {}): MyListing {
  return makeListing({
    title: 'iPhone 13, 128 GB',
    description: 'Blue, always in a case, battery health 91%, with the original box.',
    condition: 'good',
    details: { brand: 'apple', ram: 4 },
    pricePaise: 3_500_000,
    minPricePaise: 3_000_000,
    location: { lat: 12.9716, lng: 77.5946 },
    approxLocation: { lat: 12.97, lng: 77.59 },
    locality: 'Koramangala, Bengaluru',
    photos: [makePhoto(), makePhoto(), makePhoto()],
    video: makeVideo(),
    ...overrides,
  });
}

export function makeSummary(overrides: Partial<MyListingSummary> = {}): MyListingSummary {
  return {
    id: LISTING_ID,
    status: 'draft',
    title: null,
    pricePaise: null,
    coverPhotoUrl: null,
    viewCount: 0,
    rejectionReason: null,
    moderation: NO_MODERATION,
    publishedAt: null,
    expiresAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

/** Mobiles › Mobile phones (+ Tablets). */
export const CATEGORY_TREE: CategoryTreeNode[] = [
  {
    id: TOP_ID,
    slug: 'mobiles',
    parentId: null,
    name: { en: 'Mobiles', hi: 'मोबाइल' },
    icon: null,
    sortOrder: 1,
    isLeaf: false,
    children: [
      {
        id: LEAF_ID,
        slug: 'mobile-phones',
        parentId: TOP_ID,
        name: { en: 'Mobile phones', hi: 'मोबाइल फ़ोन' },
        icon: null,
        sortOrder: 1,
        isLeaf: true,
      },
      {
        id: OTHER_LEAF_ID,
        slug: 'tablets',
        parentId: TOP_ID,
        name: { en: 'Tablets', hi: 'टैबलेट' },
        icon: null,
        sortOrder: 2,
        isLeaf: true,
      },
    ],
  },
];

export const PHONE_FIELDS: AttributeDefinition[] = [
  {
    key: 'brand',
    label: { en: 'Brand', hi: 'ब्रांड' },
    required: true,
    filterable: true,
    type: 'select',
    options: [
      { value: 'apple', label: { en: 'Apple' } },
      { value: 'samsung', label: { en: 'Samsung' } },
    ],
  },
  {
    key: 'ram',
    label: { en: 'RAM', hi: 'रैम' },
    required: false,
    filterable: true,
    type: 'integer',
    min: 1,
    max: 64,
    unit: { en: 'GB' },
  },
];

export function makeCategoryDetail(attributes = PHONE_FIELDS): CategoryDetail {
  const leaf = CATEGORY_TREE[0]?.children[0];
  if (leaf === undefined) throw new Error('fixture');
  return { ...leaf, parent: null, children: [], attributes };
}

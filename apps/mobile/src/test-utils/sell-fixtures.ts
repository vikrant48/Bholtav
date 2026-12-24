// Test helpers only: listings, media, categories and a fake device for the sell screens.
import { jest } from '@jest/globals';
import type {
  CategoryDetail,
  CategoryList,
  Media,
  MyListing,
  MyListingSummary,
} from '@bholtav/api-client';
import type { SellDevice } from '@/lib/sell/device';

/** A valid UUID (v7 layout) ending in `n`. */
export function uuid(n: number): string {
  return `0193b3a0-7c1e-7d2a-9f00-${String(n).padStart(12, '0')}`;
}

export const LISTING_ID = uuid(1);
export const PARENT_CATEGORY_ID = uuid(100);
export const CATEGORY_ID = uuid(101);

export function photoMedia(n: number, overrides: Partial<Media> = {}): Media {
  const variant = (size: string) => ({
    url: `https://cdn.test/photos/${String(n)}-${size}.webp`,
    width: 400,
    height: 300,
  });
  return {
    id: uuid(200 + n),
    purpose: 'listing_photo',
    status: 'ready',
    failureReason: null,
    image: {
      width: 1600,
      height: 1200,
      variants: { thumb: variant('thumb'), medium: variant('medium'), large: variant('large') },
    },
    video: null,
    createdAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

export function videoMedia(overrides: Partial<Media> = {}): Media {
  return {
    id: uuid(300),
    purpose: 'listing_video',
    status: 'ready',
    failureReason: null,
    image: null,
    video: {
      playbackId: 'playback-1',
      durationSeconds: 8,
      streamUrl: 'https://stream.test/playback-1.m3u8',
      thumbnailUrl: 'https://image.test/playback-1/thumbnail.jpg',
    },
    createdAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

/**
 * No moderation state. The generated client drops `null` from nullable enums
 * (`ListingModeration.state`), so the API's real value needs a cast here.
 */
const NO_MODERATION = { state: null, reason: null } as unknown as MyListing['moderation'];

/** A draft with only its category chosen. */
export function draftListing(overrides: Partial<MyListing> = {}): MyListing {
  return {
    id: LISTING_ID,
    status: 'draft',
    categoryId: CATEGORY_ID,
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
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:30:00.000Z',
    ...overrides,
  };
}

/** A listing with everything publishing needs. */
export function completeListing(overrides: Partial<MyListing> = {}): MyListing {
  return draftListing({
    title: 'iPhone 13, 128 GB',
    description: 'Used for one year, no scratches, battery health 90 percent.',
    condition: 'good',
    details: { brand: 'apple', ram: 4 },
    pricePaise: 3_500_000,
    location: { lat: 12.93524, lng: 77.62448 },
    approxLocation: { lat: 12.94, lng: 77.62 },
    locality: 'Koramangala, Bengaluru',
    photos: [photoMedia(1), photoMedia(2), photoMedia(3)],
    video: videoMedia(),
    ...overrides,
  });
}

export const categoryTree: CategoryList = {
  items: [
    {
      id: PARENT_CATEGORY_ID,
      slug: 'mobiles',
      parentId: null,
      name: { en: 'Mobiles', hi: 'मोबाइल' },
      icon: null,
      sortOrder: 1,
      isLeaf: false,
      children: [
        {
          id: CATEGORY_ID,
          slug: 'mobile-phones',
          parentId: PARENT_CATEGORY_ID,
          name: { en: 'Mobile phones', hi: 'मोबाइल फ़ोन' },
          icon: null,
          sortOrder: 1,
          isLeaf: true,
        },
      ],
    },
  ],
};

export const categoryDetail: CategoryDetail = {
  id: CATEGORY_ID,
  slug: 'mobile-phones',
  parentId: PARENT_CATEGORY_ID,
  name: { en: 'Mobile phones', hi: 'मोबाइल फ़ोन' },
  icon: null,
  sortOrder: 1,
  isLeaf: true,
  parent: null,
  children: [],
  attributes: [
    {
      key: 'brand',
      label: { en: 'Brand', hi: 'ब्रांड' },
      required: true,
      filterable: true,
      type: 'select',
      options: [
        { value: 'apple', label: { en: 'Apple' } },
        { value: 'samsung', label: { en: 'Samsung' } },
        { value: 'xiaomi', label: { en: 'Xiaomi' } },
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
  ],
};

export function listingSummary(overrides: Partial<MyListingSummary> = {}): MyListingSummary {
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
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:30:00.000Z',
    ...overrides,
  };
}

/** A device whose pickers are cancelled and whose uploads never finish, unless a test says so. */
export function fakeSellDevice(overrides: Partial<SellDevice> = {}): SellDevice {
  const never = <T>() => new Promise<T>(() => undefined);
  return {
    pickPhotos: jest.fn<SellDevice['pickPhotos']>(() => Promise.resolve({ status: 'cancelled' })),
    takePhoto: jest.fn<SellDevice['takePhoto']>(() => Promise.resolve({ status: 'cancelled' })),
    rotatePhoto: jest.fn<SellDevice['rotatePhoto']>((photo) => Promise.resolve(photo)),
    cropPhoto: jest.fn<SellDevice['cropPhoto']>((photo) => Promise.resolve(photo)),
    uploadPhoto: jest.fn<SellDevice['uploadPhoto']>(() => never()),
    pickVideo: jest.fn<SellDevice['pickVideo']>(() => Promise.resolve({ status: 'cancelled' })),
    recordVideo: jest.fn<SellDevice['recordVideo']>(() => Promise.resolve({ status: 'cancelled' })),
    uploadVideo: jest.fn<SellDevice['uploadVideo']>(() => never()),
    locate: jest.fn<SellDevice['locate']>(() => Promise.resolve({ status: 'denied' })),
    reverseGeocode: jest.fn<SellDevice['reverseGeocode']>(() => Promise.resolve(null)),
    ...overrides,
  };
}

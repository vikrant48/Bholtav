import { describe, expect, it } from 'vitest';
import type { AttributeDefinition } from './categories.js';
import type { MyListing } from './listings.js';
import { MAX_SOURCE_VIDEO_SECONDS, type Media, videoClipSchema } from './media.js';
import { ValidationMessage } from './messages.js';
import {
  clampVideoClip,
  defaultVideoClip,
  diffListingPatch,
  firstIncompleteSellStep,
  isSellStep,
  isSellStepComplete,
  needsVideoClip,
  normalizeListingDetails,
  SELL_STEPS,
  sellDraftValuesOf,
  sellStepIndex,
  sellStepIssues,
  sellStepOfIssuePath,
  sellWizardMode,
  sourceVideoDurationProblem,
} from './sell-wizard.js';

const uuid = (n: number) => `0193b3a0-7c1e-7d2a-9f00-${String(n).padStart(12, '0')}`;
const NOW = new Date('2026-12-20T10:00:00.000Z');

function media(n: number, overrides: Partial<Media> = {}): Media {
  return {
    id: uuid(n),
    purpose: 'listing_photo',
    status: 'ready',
    failureReason: null,
    image: null,
    video: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function draft(overrides: Partial<MyListing> = {}): MyListing {
  return {
    id: uuid(900),
    status: 'draft',
    categoryId: null,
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
    moderation: { state: null, reason: null },
    submittedAt: null,
    publishedAt: null,
    expiresAt: null,
    soldAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function complete(overrides: Partial<MyListing> = {}): MyListing {
  return draft({
    categoryId: uuid(1),
    title: 'iPhone 13, 128 GB',
    description: 'Used for two years, always with a cover. Battery health 88%.',
    condition: 'good',
    details: { brand: 'apple' },
    pricePaise: 35_000_00,
    minPricePaise: 30_000_00,
    location: { lat: 19.07, lng: 72.88 },
    locality: 'Andheri West, Mumbai',
    photos: [media(10), media(11), media(12)],
    video: media(20, { purpose: 'listing_video' }),
    ...overrides,
  });
}

const fields: AttributeDefinition[] = [
  {
    key: 'brand',
    type: 'select',
    label: { en: 'Brand' },
    required: true,
    filterable: true,
    options: [
      { value: 'apple', label: { en: 'Apple' } },
      { value: 'samsung', label: { en: 'Samsung' } },
    ],
  },
  {
    key: 'ramGb',
    type: 'integer',
    label: { en: 'RAM' },
    required: false,
    filterable: true,
    min: 1,
  },
];

const messagesOf = (issues: { message: string }[]) => issues.map((issue) => issue.message);

describe('steps', () => {
  it('lists the seven steps in order', () => {
    expect(SELL_STEPS).toEqual([
      'category',
      'details',
      'photos',
      'video',
      'price',
      'location',
      'preview',
    ]);
    expect(sellStepIndex('category')).toBe(0);
    expect(sellStepIndex('preview')).toBe(6);
    expect(isSellStep('photos')).toBe(true);
    expect(isSellStep('publish')).toBe(false);
    expect(isSellStep(3)).toBe(false);
  });

  it('maps API issue paths to the step that edits the field', () => {
    expect(sellStepOfIssuePath(['categoryId'])).toBe('category');
    for (const field of ['title', 'description', 'condition', 'purchaseYear', 'reasonForSelling']) {
      expect(sellStepOfIssuePath([field])).toBe('details');
    }
    expect(sellStepOfIssuePath(['details', 'ramGb'])).toBe('details');
    expect(sellStepOfIssuePath(['photoIds', 2])).toBe('photos');
    expect(sellStepOfIssuePath(['photoIds'])).toBe('photos');
    expect(sellStepOfIssuePath(['videoId'])).toBe('video');
    for (const field of ['pricePaise', 'minPricePaise', 'openToOffers']) {
      expect(sellStepOfIssuePath([field])).toBe('price');
    }
    expect(sellStepOfIssuePath(['location', 'lat'])).toBe('location');
    expect(sellStepOfIssuePath(['locality'])).toBe('location');
    expect(sellStepOfIssuePath([])).toBeNull();
    expect(sellStepOfIssuePath([0])).toBeNull();
    expect(sellStepOfIssuePath(['status'])).toBeNull();
    expect(sellStepOfIssuePath(['toString'])).toBeNull();
  });
});

describe('sellStepIssues', () => {
  it('reports what each step of an empty draft is missing', () => {
    const listing = draft();
    expect(messagesOf(sellStepIssues('category', listing))).toEqual([
      ValidationMessage.ListingCategoryRequired,
    ]);
    expect(messagesOf(sellStepIssues('details', listing)).sort()).toEqual(
      [
        ValidationMessage.ListingConditionRequired,
        ValidationMessage.ListingDescriptionRequired,
        ValidationMessage.ListingTitleRequired,
      ].sort(),
    );
    expect(messagesOf(sellStepIssues('photos', listing))).toEqual([
      ValidationMessage.ListingPhotosTooFew,
    ]);
    expect(messagesOf(sellStepIssues('video', listing))).toEqual([
      ValidationMessage.ListingVideoRequired,
    ]);
    expect(messagesOf(sellStepIssues('price', listing))).toEqual([ValidationMessage.PriceRequired]);
    expect(messagesOf(sellStepIssues('location', listing))).toEqual([
      ValidationMessage.ListingLocationRequired,
    ]);
    // One issue each for category, photos, video, price and location; three for details.
    expect(sellStepIssues('preview', listing)).toHaveLength(8);
  });

  it('accepts a complete listing on every step', () => {
    for (const step of SELL_STEPS) {
      expect(sellStepIssues(step, complete(), fields, NOW), step).toEqual([]);
      expect(isSellStepComplete(step, complete(), fields, NOW)).toBe(true);
    }
  });

  it('checks the category details only when the fields are given', () => {
    const listing = complete({ details: { ramGb: 0 } });
    expect(sellStepIssues('details', listing)).toEqual([]);
    expect(sellStepIssues('details', listing, fields, NOW)).toEqual(
      expect.arrayContaining([
        { path: ['details', 'brand'], message: ValidationMessage.AttributeRequired },
        { path: ['details', 'ramGb'], message: ValidationMessage.AttributeTooSmall },
      ]),
    );
  });

  it('needs every photo and the video processed', () => {
    const listing = complete({
      photos: [media(10), media(11, { status: 'processing' }), media(12, { status: 'failed' })],
      video: media(20, { purpose: 'listing_video', status: 'pending_upload' }),
    });
    expect(sellStepIssues('photos', listing)).toEqual([
      { path: ['photoIds', 1], message: ValidationMessage.ListingMediaNotReady },
      { path: ['photoIds', 2], message: ValidationMessage.ListingMediaUnavailable },
    ]);
    expect(sellStepIssues('video', listing)).toEqual([
      { path: ['videoId'], message: ValidationMessage.ListingMediaNotReady },
    ]);
  });

  it('limits photos to 3–10', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => media(100 + i));
    expect(messagesOf(sellStepIssues('photos', complete({ photos: eleven })))).toEqual([
      ValidationMessage.ListingPhotosTooMany,
    ]);
    expect(
      messagesOf(sellStepIssues('photos', complete({ photos: [media(1), media(2)] }))),
    ).toEqual([ValidationMessage.ListingPhotosTooFew]);
  });

  it('refuses a hidden minimum above the asking price', () => {
    expect(
      sellStepIssues('price', complete({ pricePaise: 1000_00, minPricePaise: 2000_00 })),
    ).toEqual([{ path: ['minPricePaise'], message: ValidationMessage.ListingMinPriceAbovePrice }]);
  });
});

describe('firstIncompleteSellStep', () => {
  it('resumes at the first step with something missing', () => {
    expect(firstIncompleteSellStep(draft())).toBe('category');
    expect(firstIncompleteSellStep(draft({ categoryId: uuid(1) }))).toBe('details');
    expect(
      firstIncompleteSellStep(complete({ photos: [media(1)], location: null }), fields, NOW),
    ).toBe('photos');
    expect(firstIncompleteSellStep(complete({ location: null }), fields, NOW)).toBe('location');
    expect(firstIncompleteSellStep(complete({ details: {} }), fields, NOW)).toBe('details');
    expect(firstIncompleteSellStep(complete(), fields, NOW)).toBe('preview');
  });
});

describe('sellWizardMode', () => {
  it('auto-saves drafts, edits published listings, and locks reserved and sold ones', () => {
    expect(sellWizardMode('draft')).toBe('draft');
    expect(sellWizardMode('rejected')).toBe('draft');
    expect(sellWizardMode('pending_review')).toBe('edit');
    expect(sellWizardMode('active')).toBe('edit');
    expect(sellWizardMode('expired')).toBe('edit');
    expect(sellWizardMode('reserved')).toBe('readonly');
    expect(sellWizardMode('sold')).toBe('readonly');
    expect(sellWizardMode('removed')).toBe('readonly');
    expect(sellWizardMode('archived')).toBe('readonly');
  });
});

describe('diffListingPatch', () => {
  it('returns nothing when nothing changed', () => {
    const saved = complete();
    expect(diffListingPatch(saved, sellDraftValuesOf(saved))).toEqual({});
    expect(diffListingPatch(saved, {})).toEqual({});
  });

  it('returns only the changed fields', () => {
    const saved = complete();
    expect(
      diffListingPatch(saved, {
        ...sellDraftValuesOf(saved),
        title: 'iPhone 13, 256 GB',
        pricePaise: 34_000_00,
        openToOffers: false,
      }),
    ).toEqual({ title: 'iPhone 13, 256 GB', pricePaise: 34_000_00, openToOffers: false });
  });

  it('compares text the way the server stores it', () => {
    const saved = complete();
    expect(diffListingPatch(saved, { title: '  iPhone 13, 128 GB ' })).toEqual({});
    expect(diffListingPatch(draft(), { title: '   ', locality: '' })).toEqual({});
    expect(diffListingPatch(saved, { locality: ' ' })).toEqual({ locality: null });
    expect(diffListingPatch(saved, { reasonForSelling: ' Upgrading ' })).toEqual({
      reasonForSelling: 'Upgrading',
    });
  });

  it('compares details deeply and sends them normalized', () => {
    const saved = complete({ details: { brand: 'apple', colours: ['black', 'red'] } });
    expect(
      diffListingPatch(saved, {
        details: { colours: ['black', 'red'], brand: 'apple', note: ' ' },
      }),
    ).toEqual({});
    expect(
      diffListingPatch(saved, { details: { brand: 'apple', colours: ['red', 'black'] } }),
    ).toEqual({ details: { brand: 'apple', colours: ['red', 'black'] } });
    expect(diffListingPatch(saved, { details: { brand: ' samsung ', colours: [] } })).toEqual({
      details: { brand: 'samsung' },
    });
  });

  it('compares the location and the photo order', () => {
    const saved = complete();
    expect(diffListingPatch(saved, { location: { lat: 19.07, lng: 72.88 } })).toEqual({});
    expect(diffListingPatch(saved, { location: { lat: 19.071, lng: 72.88 } })).toEqual({
      location: { lat: 19.071, lng: 72.88 },
    });
    expect(diffListingPatch(saved, { location: null })).toEqual({ location: null });
    expect(
      diffListingPatch(saved, {
        photoIds: [uuid(10), uuid(11), uuid(12)].map((id) => id.toUpperCase()),
      }),
    ).toEqual({});
    expect(diffListingPatch(saved, { photoIds: [uuid(12), uuid(10), uuid(11)] })).toEqual({
      photoIds: [uuid(12), uuid(10), uuid(11)],
    });
    expect(diffListingPatch(saved, { videoId: null })).toEqual({ videoId: null });
  });

  it('can clear a category, a price and the hidden minimum', () => {
    const saved = complete();
    expect(
      diffListingPatch(saved, { categoryId: uuid(2), details: {}, minPricePaise: null }),
    ).toEqual({ categoryId: uuid(2), details: {}, minPricePaise: null });
  });
});

describe('normalizeListingDetails', () => {
  it('trims text and leaves out empty values', () => {
    expect(
      normalizeListingDetails({
        brand: ' apple ',
        model: '',
        ramGb: 8,
        dualSim: false,
        colours: [],
        storage: null,
        year: undefined,
      }),
    ).toEqual({ brand: 'apple', ramGb: 8, dualSim: false });
  });
});

describe('video clip', () => {
  it('checks the length of a picked video', () => {
    expect(sourceVideoDurationProblem(4.9)).toBe('too_short');
    expect(sourceVideoDurationProblem(Number.NaN)).toBe('too_short');
    expect(sourceVideoDurationProblem(5)).toBeNull();
    expect(sourceVideoDurationProblem(MAX_SOURCE_VIDEO_SECONDS)).toBeNull();
    expect(sourceVideoDurationProblem(MAX_SOURCE_VIDEO_SECONDS + 1)).toBe('too_long');
  });

  it('starts with the first 10 seconds, or the whole short video', () => {
    expect(defaultVideoClip(4)).toBeNull();
    expect(defaultVideoClip(7.25)).toEqual({ startSeconds: 0, endSeconds: 7.25 });
    expect(defaultVideoClip(10)).toEqual({ startSeconds: 0, endSeconds: 10 });
    expect(defaultVideoClip(42)).toEqual({ startSeconds: 0, endSeconds: 10 });
  });

  it('keeps an edited clip 5–10 seconds long and inside the video', () => {
    expect(clampVideoClip({ startSeconds: 0, endSeconds: 10 }, 4)).toBeNull();
    // Too long → 10 s.
    expect(clampVideoClip({ startSeconds: 2, endSeconds: 30 }, 60)).toEqual({
      startSeconds: 2,
      endSeconds: 12,
    });
    // Too short → 5 s.
    expect(clampVideoClip({ startSeconds: 2, endSeconds: 3 }, 60)).toEqual({
      startSeconds: 2,
      endSeconds: 7,
    });
    // Past the end → moved back, length kept.
    expect(clampVideoClip({ startSeconds: 55, endSeconds: 63 }, 60)).toEqual({
      startSeconds: 52,
      endSeconds: 60,
    });
    // Negative start → 0.
    expect(clampVideoClip({ startSeconds: -3, endSeconds: 4 }, 60)).toEqual({
      startSeconds: 0,
      endSeconds: 7,
    });
    // A 7 s video holds at most a 7 s clip.
    expect(clampVideoClip({ startSeconds: 1, endSeconds: 11 }, 7)).toEqual({
      startSeconds: 0,
      endSeconds: 7,
    });
    // Only the first MAX_SOURCE_VIDEO_SECONDS can be used.
    expect(clampVideoClip({ startSeconds: 400, endSeconds: 410 }, 600)).toEqual({
      startSeconds: MAX_SOURCE_VIDEO_SECONDS - 10,
      endSeconds: MAX_SOURCE_VIDEO_SECONDS,
    });
    // Player fractions are rounded to milliseconds.
    expect(clampVideoClip({ startSeconds: 1.23456, endSeconds: 9.87654 }, 60)).toEqual({
      startSeconds: 1.235,
      endSeconds: 9.877,
    });
  });

  it('produces clips the upload request accepts', () => {
    for (const duration of [5, 7.3, 10, 10.5, 61.234, MAX_SOURCE_VIDEO_SECONDS, 900]) {
      for (const start of [-1, 0, 3.3333, duration - 2, duration + 5]) {
        for (const length of [1, 5, 7.77, 10, 25]) {
          const clip = clampVideoClip(
            { startSeconds: start, endSeconds: start + length },
            duration,
          );
          expect(clip, `${String(duration)} ${String(start)} ${String(length)}`).not.toBeNull();
          if (clip === null) continue;
          expect(videoClipSchema.safeParse(clip).success).toBe(true);
          expect(clip.endSeconds).toBeLessThanOrEqual(duration);
        }
      }
    }
  });

  it('asks for a clip unless the whole 5–10 second video is used', () => {
    expect(needsVideoClip({ startSeconds: 0, endSeconds: 8 }, 8)).toBe(false);
    expect(needsVideoClip({ startSeconds: 0.01, endSeconds: 7.98 }, 8)).toBe(false);
    expect(needsVideoClip({ startSeconds: 1, endSeconds: 8 }, 8)).toBe(true);
    expect(needsVideoClip({ startSeconds: 0, endSeconds: 6 }, 8)).toBe(true);
    expect(needsVideoClip({ startSeconds: 0, endSeconds: 10 }, 10.4)).toBe(true);
    expect(needsVideoClip({ startSeconds: 0, endSeconds: 10 }, 42)).toBe(true);
  });
});

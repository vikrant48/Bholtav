import { randomUUID } from 'node:crypto';
import type { Listing, Tx } from '@bholtav/db';
import {
  type BannedTermInput,
  DEFAULT_MARKETPLACE_SETTINGS,
  DEFAULT_MODERATION_SETTINGS,
  findBannedTerms,
  type ModerationReason,
} from '@bholtav/validation';
import sharp from 'sharp';
import type { Env } from '../config/env.js';
import type { BannedTermsService } from '../moderation/banned-terms.service.js';
import { ImageChecksService } from '../moderation/image-checks.service.js';
import type { ImageModerationProvider } from '../moderation/image-moderation.provider.js';
import { ListingSignalsService } from '../moderation/listing-signals.service.js';
import {
  type MarketPriceService,
  UNKNOWN_MARKET_PRICE,
} from '../moderation/market-price.service.js';
import type { ModerationSettingsService } from '../moderation/moderation-settings.service.js';
import type {
  DuplicateCandidate,
  ModerationRepository,
  ReviewPhoto,
} from '../moderation/moderation.repository.js';
import type { ListingCache } from './listing-cache.js';
import { ListingModerationService } from './listing-moderation.service.js';
import type { ReviewSubject } from './listing-review.js';
import type { ListingsRepository } from './listings.repository.js';
import type { MarketplaceSettingsService } from '../offers/marketplace-settings.service.js';

const now = new Date('2026-12-24T10:00:00Z');
const SELLER = randomUUID();
const OTHER_LISTING = randomUUID();
const CASE_ID = randomUUID();
const PHOTO_IDS = [randomUUID(), randomUUID(), randomUUID()];
const VIDEO_ID = randomUUID();
const HASH = 0x9f3c_5a10_77e2_c4b8n;

const TERMS: BannedTermInput[] = [
  { id: randomUUID(), term: 'ganja', severity: 'block', category: 'drugs' },
  { id: randomUUID(), term: 'first copy', severity: 'review', category: 'counterfeit' },
];

const listing: Listing = {
  id: randomUUID(),
  sellerId: SELLER,
  status: 'pending_review',
  categoryId: randomUUID(),
  title: 'Three seater wooden sofa',
  description: 'Solid sheesham wood sofa with cushions, used for two years.',
  condition: 'good',
  purchaseYear: 2023,
  reasonForSelling: null,
  details: {},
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

interface OutboxInsert {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

function photo(id: string, values: Partial<ReviewPhoto> = {}): ReviewPhoto {
  return { id, moderationStatus: 'checked', nsfwConfidence: 2, phash: null, ...values };
}

function setup(
  values: Partial<Listing> = {},
  {
    photos = PHOTO_IDS.map((id) => photo(id)),
    candidates = [],
    env = { NODE_ENV: 'test', IMAGE_MODERATION_PROVIDER: 'none' } as Env,
  }: { photos?: ReviewPhoto[]; candidates?: DuplicateCandidate[]; env?: Env } = {},
) {
  let row: Listing = { ...listing, ...values };
  let openCase = false;
  const events: OutboxInsert[] = [];
  const tx = {
    insert: () => ({
      values: (inserted: OutboxInsert) => {
        events.push(inserted);
        return { returning: () => Promise.resolve([{ id: randomUUID() }]) };
      },
    }),
  } as unknown as Tx;
  const subject = (): ReviewSubject => ({
    listing: row,
    sellerStatus: 'active',
    category: { isActive: true, attributeSchema: [], hasActiveChildren: false, parent: null },
    media: [
      ...PHOTO_IDS.map((id) => ({
        id,
        ownerId: SELLER,
        purpose: 'listing_photo' as const,
        status: 'ready' as const,
      })),
      { id: VIDEO_ID, ownerId: SELLER, purpose: 'listing_video', status: 'ready' },
    ],
  });
  const listings = {
    primary: { transaction: <T>(work: (t: Tx) => Promise<T>) => work(tx) },
    find: vi.fn(() => Promise.resolve(row)),
    lock: vi.fn(() => Promise.resolve(row)),
    lockForReview: vi.fn(() => Promise.resolve(subject())),
    update: vi.fn((_tx: Tx, _id: string, changes: Partial<Listing>) => {
      row = { ...row, ...changes };
      return Promise.resolve(row);
    }),
  };
  const cases = {
    photos: vi.fn(() => Promise.resolve(photos)),
    duplicateCandidates: vi.fn(() => Promise.resolve(candidates)),
    sellerActivity: vi.fn(() =>
      Promise.resolve({ accountCreatedAt: new Date('2025-01-01T00:00:00Z'), otherSubmissions: 0 }),
    ),
    hasOpenListingCase: vi.fn(() => Promise.resolve(openCase)),
    approvedReasons: vi.fn(() => Promise.resolve([])),
    openListingCase: vi.fn(() => {
      openCase = true;
      return Promise.resolve({ id: CASE_ID, created: true });
    }),
    insertResolvedCase: vi.fn(
      (_tx: Tx, _listingId: string, _reasons: readonly ModerationReason[], _resolution: string) =>
        Promise.resolve(randomUUID()),
    ),
  };
  const bannedTerms = {
    find: (texts: readonly string[]) =>
      Promise.resolve(texts.flatMap((text) => findBannedTerms(text, TERMS))),
  };
  const signals = new ListingSignalsService(
    cases as unknown as ModerationRepository,
    bannedTerms as unknown as BannedTermsService,
    { median: () => Promise.resolve(UNKNOWN_MARKET_PRICE) } as unknown as MarketPriceService,
    env,
  );
  const service = new ListingModerationService(
    listings as unknown as ListingsRepository,
    { invalidate: vi.fn(() => Promise.resolve()) } as unknown as ListingCache,
    signals,
    {
      get: () => Promise.resolve(DEFAULT_MODERATION_SETTINGS),
    } as unknown as ModerationSettingsService,
    cases as unknown as ModerationRepository,
    {
      timings: () => Promise.resolve({ ...DEFAULT_MARKETPLACE_SETTINGS }),
    } as unknown as MarketplaceSettingsService,
  );
  return { service, cases, events, current: () => row };
}

describe('ListingModerationService (Step 19 checks)', () => {
  it('approves a clean listing', async () => {
    const { service, events, current, cases } = setup();
    await expect(service.moderate(listing.id, now)).resolves.toMatchObject({
      outcome: 'approved',
    });
    expect(current().status).toBe('active');
    expect(events.map((event) => event.eventType)).toEqual(['listing.published']);
    expect(cases.openListingCase).not.toHaveBeenCalled();
  });

  it('approves skipped photo checks in production when NSFW checks are off (brief 8.27)', async () => {
    const skipped = PHOTO_IDS.map((id) =>
      photo(id, { moderationStatus: 'skipped', nsfwConfidence: null }),
    );
    const env = { NODE_ENV: 'production', IMAGE_MODERATION_PROVIDER: 'none' } as Env;
    const off = setup({}, { photos: skipped, env });
    await expect(off.service.moderate(listing.id, now)).resolves.toMatchObject({
      outcome: 'approved',
    });

    const on = setup(
      {},
      { photos: skipped, env: { ...env, IMAGE_MODERATION_PROVIDER: 'rekognition' } },
    );
    await expect(on.service.moderate(listing.id, now)).resolves.toMatchObject({
      outcome: 'held',
    });
    expect(on.current().status).toBe('pending_review');
  });

  it('rejects a banned term of severity block with a category-level reason only', async () => {
    const { service, events, current, cases } = setup({ title: 'Fresh g4nja, best quality' });
    await expect(service.moderate(listing.id, now)).resolves.toEqual({
      outcome: 'rejected',
      reason: 'moderation.prohibited_item',
    });
    expect(current()).toMatchObject({
      status: 'rejected',
      rejectionReason: 'moderation.prohibited_item',
    });
    expect(events.map((event) => [event.eventType, event.payload['reason']])).toEqual([
      ['listing.rejected', 'moderation.prohibited_item'],
    ]);
    // The matched term is recorded for moderators only (a resolved case), never in the event.
    const reasons = cases.insertResolvedCase.mock.calls[0]?.[2];
    expect(reasons?.map((reason) => reason.code)).toEqual(['banned_term_block']);
    expect(JSON.stringify(events)).not.toContain('ganja');
  });

  it('holds a listing whose photo is used on another account: pending_review + case', async () => {
    const { service, events, current, cases } = setup(
      {},
      {
        photos: [
          photo(PHOTO_IDS[0] ?? '', { phash: HASH }),
          ...PHOTO_IDS.slice(1).map((id) => photo(id)),
        ],
        candidates: [{ otherListingId: OTHER_LISTING, phash: HASH ^ 0b101n }],
      },
    );
    await expect(service.moderate(listing.id, now)).resolves.toEqual({
      outcome: 'held',
      caseId: CASE_ID,
    });
    expect(current().status).toBe('pending_review');
    expect(cases.openListingCase).toHaveBeenCalledWith(
      expect.anything(),
      'listing_review',
      listing.id,
      [{ code: 'duplicate_image', detail: `${PHOTO_IDS[0] ?? ''}:${OTHER_LISTING}:2` }],
    );
    expect(events.map((event) => event.eventType)).toEqual(['moderation.case_opened']);

    // A repeated job finds the open case and changes nothing.
    await expect(service.moderate(listing.id, now)).resolves.toEqual({ outcome: 'skipped' });
    expect(events).toHaveLength(1);
  });

  it('rejects explicit photos found by the image moderation provider', async () => {
    const provider: ImageModerationProvider = {
      name: 'fake',
      moderate: () =>
        Promise.resolve({
          nsfwConfidence: 97,
          labels: [{ name: 'Explicit Nudity', confidence: 97 }],
        }),
    };
    const medium = await sharp({
      create: { width: 80, height: 60, channels: 3, background: '#c08060' },
    })
      .webp()
      .toBuffer();
    const checked = await new ImageChecksService(provider).check(PHOTO_IDS[0] ?? '', medium, {
      finalAttempt: true,
    });
    expect(checked).toMatchObject({ moderationStatus: 'checked', nsfwConfidence: 97 });

    const { service, current } = setup(
      {},
      {
        photos: [
          photo(PHOTO_IDS[0] ?? '', {
            moderationStatus: checked.moderationStatus,
            nsfwConfidence: checked.nsfwConfidence,
          }),
          ...PHOTO_IDS.slice(1).map((id) => photo(id)),
        ],
      },
    );
    await expect(service.moderate(listing.id, now)).resolves.toEqual({
      outcome: 'rejected',
      reason: 'moderation.inappropriate_image',
    });
    expect(current().rejectionReason).toBe('moderation.inappropriate_image');
  });

  it('sends an edited live listing with a review term back to review', async () => {
    const { service, events, current } = setup({
      status: 'active',
      publishedAt: now,
      expiresAt: now,
      description: 'Branded watch, first copy, works fine.',
    });
    await expect(
      service.remoderate(listing.id, { status: 'active', fields: ['description'] }, now),
    ).resolves.toEqual({ outcome: 'held', caseId: CASE_ID });
    expect(current().status).toBe('pending_review');
    expect(events.map((event) => event.eventType)).toEqual([
      'moderation.case_opened',
      'listing.updated',
    ]);

    // A location-only edit is not moderated again.
    await expect(
      service.remoderate(listing.id, { status: 'active', fields: ['location'] }, now),
    ).resolves.toEqual({ outcome: 'skipped' });
  });
});

import { describe, expect, it } from 'vitest';
import {
  decideListingModeration,
  DEFAULT_MODERATION_SETTINGS,
  hammingDistance64,
  isNewAccount,
  type ListingModerationSignals,
  listingModerationView,
  moderationSettingsSchema,
  newAccountLimitCheck,
  phashParts,
  phashToSigned,
} from './moderation.js';

const settings = DEFAULT_MODERATION_SETTINGS;
const DAY_MS = 86_400_000;

const clean: ListingModerationSignals = {
  bannedTerms: [],
  images: [
    { mediaId: 'p1', nsfwConfidence: 2, status: 'checked' },
    { mediaId: 'p2', nsfwConfidence: null, status: 'skipped' },
  ],
  duplicates: [],
  price: { askingPaise: 1_000_000, medianPaise: 1_200_000, samples: 40 },
  newAccount: { isNew: false, listingsLast24h: 0 },
  reportedAutoHide: false,
  providerRequired: false,
};

describe('decideListingModeration', () => {
  it('approves a clean listing', () => {
    expect(decideListingModeration(clean, settings)).toEqual({
      outcome: 'approve',
      reasons: [],
      sellerReason: null,
    });
  });

  it('rejects a block term or explicit image with a category-level reason', () => {
    const banned = decideListingModeration(
      { ...clean, bannedTerms: [{ termId: 't1', severity: 'block', category: 'drugs' }] },
      settings,
    );
    expect(banned.outcome).toBe('reject');
    expect(banned.sellerReason).toBe('moderation.prohibited_item');

    const explicit = decideListingModeration(
      { ...clean, images: [{ mediaId: 'p1', nsfwConfidence: 97, status: 'checked' }] },
      settings,
    );
    expect(explicit.outcome).toBe('reject');
    expect(explicit.sellerReason).toBe('moderation.inappropriate_image');
  });

  it('sends uncertain cases to review without a seller reason', () => {
    const cases: Partial<ListingModerationSignals>[] = [
      { bannedTerms: [{ termId: 't2', severity: 'review', category: 'counterfeit' }] },
      { images: [{ mediaId: 'p1', nsfwConfidence: 70, status: 'checked' }] },
      { images: [{ mediaId: 'p1', nsfwConfidence: null, status: 'failed' }] },
      { providerRequired: true },
      { duplicates: [{ mediaId: 'p1', otherListingId: 'l2', distance: 3 }] },
      { price: { askingPaise: 300_000, medianPaise: 1_200_000, samples: 12 } },
      { newAccount: { isNew: true, listingsLast24h: 2 } },
      { reportedAutoHide: true },
    ];
    for (const change of cases) {
      const decision = decideListingModeration({ ...clean, ...change }, settings);
      expect(decision.outcome).toBe('review');
      expect(decision.sellerReason).toBeNull();
      expect(decision.reasons.length).toBeGreaterThan(0);
    }
  });

  it('ignores weak signals', () => {
    const cases: Partial<ListingModerationSignals>[] = [
      { duplicates: [{ mediaId: 'p1', otherListingId: 'l2', distance: 9 }] },
      // Too few comparable listings to trust the median.
      { price: { askingPaise: 100_000, medianPaise: 1_200_000, samples: 3 } },
      { newAccount: { isNew: true, listingsLast24h: 1 } },
      { newAccount: { isNew: false, listingsLast24h: 30 } },
    ];
    for (const change of cases) {
      expect(decideListingModeration({ ...clean, ...change }, settings).outcome).toBe('approve');
    }
  });
});

describe('perceptual hash helpers', () => {
  it('counts differing bits of signed and unsigned hashes alike', () => {
    expect(hammingDistance64(0n, 0n)).toBe(0);
    expect(hammingDistance64(0b1011n, 0b0001n)).toBe(2);
    const high = 0xffff_0000_0000_0001n;
    expect(hammingDistance64(phashToSigned(high), high)).toBe(0);
    expect(hammingDistance64(phashToSigned(high), 0n)).toBe(17);
  });

  it('splits a hash into the four 16-bit parts of the database', () => {
    expect(phashParts(phashToSigned(0xabcd_1234_5678_9ef0n))).toEqual([
      0xabcd, 0x1234, 0x5678, 0x9ef0,
    ]);
  });
});

describe('new accounts', () => {
  const createdAt = new Date('2026-12-20T10:00:00Z');
  const now = new Date('2026-12-22T10:00:00Z');

  it('treats accounts younger than newAccountDays as new', () => {
    expect(isNewAccount(createdAt, now, settings)).toBe(true);
    expect(isNewAccount(createdAt, new Date(createdAt.getTime() + 7 * DAY_MS), settings)).toBe(
      false,
    );
  });

  it('limits daily listings and active listings of new accounts only', () => {
    const oldest = new Date('2026-12-21T18:00:00Z');
    expect(
      newAccountLimitCheck(
        'listing',
        {
          accountCreatedAt: createdAt,
          now,
          last24h: 4,
          oldestLast24hAt: oldest,
          activeListings: 4,
        },
        settings,
      ),
    ).toEqual({ ok: true });
    expect(
      newAccountLimitCheck(
        'listing',
        {
          accountCreatedAt: createdAt,
          now,
          last24h: 5,
          oldestLast24hAt: oldest,
          activeListings: 5,
        },
        settings,
      ),
    ).toEqual({
      ok: false,
      code: 'moderation.new_account_listing_limit',
      retryAt: new Date(oldest.getTime() + DAY_MS),
    });
    expect(
      newAccountLimitCheck(
        'listing',
        { accountCreatedAt: createdAt, now, last24h: 0, oldestLast24hAt: null, activeListings: 10 },
        settings,
      ),
    ).toMatchObject({ ok: false, code: 'moderation.new_account_active_limit' });
    const later = new Date(createdAt.getTime() + 8 * DAY_MS);
    expect(
      newAccountLimitCheck(
        'conversation',
        { accountCreatedAt: createdAt, now: later, last24h: 99, oldestLast24hAt: later },
        settings,
      ),
    ).toEqual({ ok: true });
  });

  it('never gives a retry time after the account stops being new', () => {
    const nearEnd = new Date(createdAt.getTime() + 7 * DAY_MS - 3_600_000);
    const result = newAccountLimitCheck(
      'negotiation',
      { accountCreatedAt: createdAt, now: nearEnd, last24h: 10, oldestLast24hAt: nearEnd },
      settings,
    );
    expect(result).toEqual({
      ok: false,
      code: 'moderation.new_account_offer_limit',
      retryAt: new Date(createdAt.getTime() + 7 * DAY_MS),
    });
  });
});

describe('settings and views', () => {
  it('accepts the defaults and refuses a review confidence above the reject confidence', () => {
    expect(moderationSettingsSchema.safeParse(settings).success).toBe(true);
    expect(
      moderationSettingsSchema.safeParse({ ...settings, nsfwReviewConfidence: 95 }).success,
    ).toBe(false);
  });

  it('shows the moderation state of a listing to its seller', () => {
    expect(listingModerationView('pending_review', 'moderation.reported')).toEqual({
      state: 'under_review',
      reason: null,
    });
    expect(listingModerationView('rejected', 'moderation.prohibited_item')).toEqual({
      state: 'rejected',
      reason: 'moderation.prohibited_item',
    });
    expect(listingModerationView('active', null)).toEqual({ state: null, reason: null });
  });
});

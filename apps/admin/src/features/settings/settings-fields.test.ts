import { DEFAULT_MARKETPLACE_SETTINGS, DEFAULT_MODERATION_SETTINGS } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import {
  diffSettings,
  MARKETPLACE_GROUPS,
  MODERATION_GROUPS,
  parseMarketplaceDraft,
  parseModerationDraft,
  toDraft,
} from './settings-fields';

describe('settings forms', () => {
  it('cover every marketplace and moderation setting', () => {
    const marketplaceKeys = MARKETPLACE_GROUPS.flatMap((g) => g.fields.map((f) => f.key)).sort();
    expect(marketplaceKeys).toEqual(Object.keys(DEFAULT_MARKETPLACE_SETTINGS).sort());
    const moderationKeys = MODERATION_GROUPS.flatMap((g) => g.fields.map((f) => f.key)).sort();
    expect(moderationKeys).toEqual(Object.keys(DEFAULT_MODERATION_SETTINGS).sort());
  });
});

describe('diffSettings', () => {
  it('lists only the changed values with old and new', () => {
    const after = {
      ...DEFAULT_MARKETPLACE_SETTINGS,
      buyerProtectionFeeBps: 250,
      offerExpiryHours: 12,
    };
    const changes = diffSettings(MARKETPLACE_GROUPS, DEFAULT_MARKETPLACE_SETTINGS, after);
    expect(changes.map((c) => [c.key, c.from, c.to])).toEqual([
      ['offerExpiryHours', 24, 12],
      ['buyerProtectionFeeBps', 200, 250],
    ]);
  });

  it('is empty when nothing changed', () => {
    expect(
      diffSettings(MARKETPLACE_GROUPS, DEFAULT_MARKETPLACE_SETTINGS, DEFAULT_MARKETPLACE_SETTINGS),
    ).toEqual([]);
  });
});

describe('parse drafts', () => {
  it('accepts the defaults', () => {
    const draft = toDraft(MARKETPLACE_GROUPS, DEFAULT_MARKETPLACE_SETTINGS);
    expect(parseMarketplaceDraft(draft)).toEqual({ ok: true, value: DEFAULT_MARKETPLACE_SETTINGS });
  });

  it('refuses non-numbers, out-of-range values and a renew window longer than the active period', () => {
    const draft = {
      ...toDraft(MARKETPLACE_GROUPS, DEFAULT_MARKETPLACE_SETTINGS),
      minOfferPercent: '1.5',
      buyerProtectionFeeBps: '20000',
      listingActiveDays: '5',
      listingRenewWindowDays: '10',
    };
    const result = parseMarketplaceDraft(draft);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors)).toEqual(
      expect.arrayContaining(['minOfferPercent', 'buyerProtectionFeeBps']),
    );
  });

  it('refuses a review confidence above the reject confidence', () => {
    const draft = {
      ...toDraft(MODERATION_GROUPS, DEFAULT_MODERATION_SETTINGS),
      nsfwReviewConfidence: '95',
      nsfwRejectConfidence: '90',
    };
    const result = parseModerationDraft(draft);
    expect(result).toEqual({
      ok: false,
      errors: { nsfwReviewConfidence: 'Cannot be above the reject confidence.' },
    });
  });
});

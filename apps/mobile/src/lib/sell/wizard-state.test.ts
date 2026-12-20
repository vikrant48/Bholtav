import { describe, expect, it } from '@jest/globals';
import type { AttributeDefinition } from '@bholtav/validation';
import { categoryDetail, completeListing, draftListing } from '@/test-utils/sell-fixtures';
import {
  currentValues,
  issuesByPath,
  issuesByStep,
  issuesFromFieldMap,
  replaceFieldErrors,
  splitValidPatch,
  withDetail,
  wizardListing,
} from './wizard-state';

const fields = categoryDetail.attributes as AttributeDefinition[];

describe('splitValidPatch', () => {
  it('keeps valid fields and reports the invalid ones', () => {
    const values = currentValues(draftListing(), {});
    const { valid, issues } = splitValidPatch(
      { title: 'iPhone 13', purchaseYear: 1900, details: { brand: 'apple' } },
      values,
      fields,
    );
    expect(valid).toEqual({ title: 'iPhone 13', details: { brand: 'apple' } });
    expect(issues).toEqual([
      { path: ['purchaseYear'], message: 'validation.listing.purchase_year_invalid' },
    ]);
  });

  it('checks the category details (partially: a draft may miss required ones)', () => {
    const values = currentValues(draftListing(), {});
    const { valid, issues } = splitValidPatch({ details: { ram: 999 } }, values, fields);
    expect(valid).toEqual({});
    expect(issues).toEqual([
      { path: ['details', 'ram'], message: 'validation.attribute.too_large' },
    ]);
    expect(splitValidPatch({ details: { ram: 8 } }, values, fields).valid).toEqual({
      details: { ram: 8 },
    });
  });

  it('holds back the prices while the minimum is above the asking price', () => {
    const values = currentValues(draftListing({ minPricePaise: 300_000 }), {
      pricePaise: 200_000,
    });
    const { valid, issues } = splitValidPatch(
      { pricePaise: 200_000, title: 'Chair' },
      values,
      fields,
    );
    expect(valid).toEqual({ title: 'Chair' });
    expect(issues).toEqual([
      { path: ['minPricePaise'], message: 'validation.listing.min_price_above_price' },
    ]);
  });
});

describe('field errors', () => {
  it('replaces the errors of the fields just saved, keeps the others', () => {
    const next = replaceFieldErrors(
      { title: 'validation.listing.title_too_long', 'details.ram': 'validation.attribute.invalid' },
      ['details'],
      [{ path: ['details', 'brand'], message: 'validation.attribute.not_an_option' }],
    );
    expect(next).toEqual({
      title: 'validation.listing.title_too_long',
      'details.brand': 'validation.attribute.not_an_option',
    });
  });

  it('reads API issue paths and groups them by step', () => {
    const issues = issuesFromFieldMap({
      'details.brand': 'validation.attribute.required',
      'photoIds.1': 'validation.listing.media_not_ready',
      videoId: 'validation.listing.video_required',
      '': 'validation.invalid',
    });
    expect(issuesByPath(issues)['photoIds.1']).toBe('validation.listing.media_not_ready');
    const byStep = issuesByStep(issues);
    expect([...byStep.keys()]).toEqual(['details', 'photos', 'video']);
  });
});

describe('wizard values', () => {
  it('applies the edits on top of the saved listing', () => {
    const listing = completeListing();
    const values = currentValues(listing, { title: 'New title', photoIds: [] });
    expect(values.title).toBe('New title');
    expect(values.photoIds).toEqual([]);
    expect(values.pricePaise).toBe(listing.pricePaise);
    const checked = wizardListing(values, [], null);
    expect(checked.photos).toEqual([]);
    expect(checked.video).toBeNull();
  });

  it('changes and removes one category field', () => {
    expect(withDetail({ brand: 'apple', ram: 4 }, 'ram', 8)).toEqual({ brand: 'apple', ram: 8 });
    expect(withDetail({ brand: 'apple', ram: 4 }, 'ram', undefined)).toEqual({ brand: 'apple' });
  });
});

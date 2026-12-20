import { sellDraftValuesOf } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import {
  makeCompleteListing,
  makeListing,
  makePhoto,
  mediaId,
  PHONE_FIELDS,
} from '@/test-utils/listings';
import {
  issuesToFields,
  mediaMap,
  stepsOfFieldPaths,
  stepsWithIssues,
  validateListingPatch,
  wizardListing,
} from './wizard-listing';

describe('wizard listing helpers', () => {
  it('builds the checked listing from the form values and the known media', () => {
    const listing = makeCompleteListing();
    const uploaded = makePhoto({ id: mediaId(0xabc) });
    const values = {
      ...sellDraftValuesOf(listing),
      photoIds: [...listing.photos.map((photo) => photo.id), uploaded.id.toUpperCase()],
    };
    const media = mediaMap(listing.photos, [listing.video], [uploaded, null]);
    const checked = wizardListing(values, media);
    expect(checked.photos).toHaveLength(4);
    expect(checked.photos[3]).toBe(uploaded);
    expect(checked.video?.id).toBe(listing.video?.id);
    // Unknown IDs count as still processing (the server checks them).
    const unknown = wizardListing({ ...values, videoId: mediaId(0xdead) }, media);
    expect(unknown.video).toEqual({ id: mediaId(0xdead), status: 'processing' });
  });

  it('maps issues to field paths and steps in wizard order', () => {
    const issues = [
      { path: ['pricePaise'], message: 'validation.price.required' },
      { path: ['details', 'ram'], message: 'validation.attribute.too_large' },
      { path: ['details', 'ram'], message: 'validation.attribute.invalid' },
      { path: ['photoIds', 1], message: 'validation.listing.media_not_ready' },
    ];
    expect(issuesToFields(issues)).toEqual({
      pricePaise: 'validation.price.required',
      'details.ram': 'validation.attribute.too_large',
      'photoIds.1': 'validation.listing.media_not_ready',
    });
    expect(stepsWithIssues(issues)).toEqual(['details', 'photos', 'price']);
    expect(stepsOfFieldPaths(['location.lat', 'videoId', 'unknown'])).toEqual([
      'video',
      'location',
    ]);
  });

  it('checks a draft change like the API (write schema, fields, minimum price)', () => {
    const values = sellDraftValuesOf(makeListing());
    expect(validateListingPatch({ title: 'Fine title' }, values, PHONE_FIELDS)).toEqual({});
    expect(
      validateListingPatch({ title: 'x'.repeat(81) }, { ...values, title: 'x'.repeat(81) }, null),
    ).toEqual({ title: 'validation.listing.title_too_long' });
    // Category fields: a partial draft is fine, wrong values are not.
    expect(validateListingPatch({ details: { brand: 'apple' } }, values, PHONE_FIELDS)).toEqual({});
    expect(validateListingPatch({ details: { ram: 512 } }, values, PHONE_FIELDS)).toEqual({
      'details.ram': 'validation.attribute.too_large',
    });
    expect(validateListingPatch({ details: { colour: 'red' } }, values, PHONE_FIELDS)).toEqual({
      'details.colour': 'validation.attribute.unknown',
    });
    // Unknown fields cannot be checked before the category's fields are loaded.
    expect(validateListingPatch({ details: { ram: 512 } }, values, null)).toEqual({});

    const prices = { ...values, pricePaise: 100_000, minPricePaise: 200_000 };
    expect(validateListingPatch({ minPricePaise: 200_000 }, prices, null)).toEqual({
      minPricePaise: 'validation.listing.min_price_above_price',
    });
    expect(validateListingPatch({ pricePaise: 100_000 }, prices, null)).toEqual({
      minPricePaise: 'validation.listing.min_price_above_price',
      pricePaise: 'validation.listing.min_price_above_price',
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  categoryPath,
  cityPath,
  listingIdFromSlug,
  listingPath,
  listingSlug,
} from './public-urls.js';

const ID = '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70';

describe('listingSlug', () => {
  it('lower-cases and joins words with dashes', () => {
    expect(listingSlug('iPhone 13 Pro — 128GB, Blue!')).toBe('iphone-13-pro-128gb-blue');
  });

  it('keeps Devanagari letters and vowel signs', () => {
    expect(listingSlug('लकड़ी की मेज़')).toBe('लकड़ी-की-मेज़');
  });

  it('cuts at a word boundary within 60 characters', () => {
    const slug = listingSlug('word '.repeat(30));
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('falls back to "item"', () => {
    expect(listingSlug('!!! ---')).toBe('item');
  });
});

describe('listingPath / listingIdFromSlug', () => {
  it('builds /item/<slug>-<id> and reads the ID back', () => {
    const path = listingPath({ id: ID.toUpperCase(), title: 'Wooden table' });
    expect(path).toBe(`/item/wooden-table-${ID}`);
    expect(listingIdFromSlug(path.slice('/item/'.length))).toBe(ID);
  });

  it('encodes non-Latin slugs', () => {
    const path = listingPath({ id: ID, title: 'मेज़' });
    expect(path).toBe(`/item/${encodeURIComponent('मेज़')}-${ID}`);
    expect(listingIdFromSlug(decodeURIComponent(path.slice('/item/'.length)))).toBe(ID);
  });

  it('returns null without an ID at the end', () => {
    expect(listingIdFromSlug('wooden-table')).toBeNull();
    expect(listingIdFromSlug(`${ID}-wooden-table`)).toBeNull();
  });
});

describe('categoryPath / cityPath', () => {
  it('builds browse paths', () => {
    expect(categoryPath('mobiles')).toBe('/c/mobiles');
    expect(cityPath('pune')).toBe('/city/pune');
    expect(cityPath('pune', 'mobiles')).toBe('/city/pune/mobiles');
  });
});

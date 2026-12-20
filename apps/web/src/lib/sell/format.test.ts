import { describe, expect, it } from 'vitest';
import { CATEGORY_TREE, LEAF_ID, PHONE_FIELDS, TOP_ID } from '@/test-utils/listings';
import { detailRows, formatDetailValue } from './details';
import {
  categoryLabel,
  findCategory,
  formatPrice,
  localized,
  parseRupeesInput,
  rupeesText,
} from './format';
import { formatClipTime } from './video';

const texts = { yes: 'Yes', no: 'No' };

describe('sell formatting', () => {
  it('formats prices with Indian grouping and reads typed rupees', () => {
    expect(formatPrice(12_500_000, 'en')).toBe('₹1,25,000');
    expect(rupeesText(null)).toBe('');
    expect(rupeesText(250_000)).toBe('2500');
    expect(parseRupeesInput('')).toEqual({ ok: true, paise: null });
    expect(parseRupeesInput('₹ 1,25,000')).toEqual({ ok: true, paise: 12_500_000 });
    expect(parseRupeesInput('12.50')).toEqual({
      ok: false,
      key: 'validation.price.not_whole_rupees',
    });
    expect(parseRupeesInput('abc')).toEqual({ ok: false, key: 'validation.price.invalid' });
  });

  it('picks the UI language with an English fallback', () => {
    expect(localized({ en: 'Brand', hi: 'ब्रांड' }, 'hi')).toBe('ब्रांड');
    expect(localized({ en: 'Brand' }, 'hi')).toBe('Brand');
  });

  it('finds a category and names it with its parent', () => {
    const place = findCategory(CATEGORY_TREE, LEAF_ID.toUpperCase());
    expect(place?.top.id).toBe(TOP_ID);
    expect(place === null ? null : categoryLabel(place, 'en')).toBe('Mobiles › Mobile phones');
    expect(findCategory(CATEGORY_TREE, null)).toBeNull();
    expect(findCategory(CATEGORY_TREE, '0193b3a0-7c1e-7d2a-9f00-00000000ffff')).toBeNull();
  });

  it('shows category details as buyers read them', () => {
    const [brand, ram] = PHONE_FIELDS;
    if (brand === undefined || ram === undefined) throw new Error('fixture');
    expect(formatDetailValue(brand, 'apple', 'en', texts)).toBe('Apple');
    expect(formatDetailValue(ram, 8, 'en', texts)).toBe('8 GB');
    expect(formatDetailValue(ram, 'eight', 'en', texts)).toBeNull();
    expect(
      formatDetailValue(
        {
          key: 'charger',
          label: { en: 'Charger' },
          required: false,
          filterable: false,
          type: 'boolean',
        },
        true,
        'en',
        texts,
      ),
    ).toBe('Yes');
    expect(detailRows(PHONE_FIELDS, { ram: 6, brand: 'samsung' }, 'en', texts)).toEqual([
      { key: 'brand', label: 'Brand', value: 'Samsung' },
      { key: 'ram', label: 'RAM', value: '6 GB' },
    ]);
  });

  it('formats clip times as m:ss.s', () => {
    expect(formatClipTime(0)).toBe('0:00.0');
    expect(formatClipTime(7.25)).toBe('0:07.3');
    expect(formatClipTime(75.04)).toBe('1:15.0');
  });
});

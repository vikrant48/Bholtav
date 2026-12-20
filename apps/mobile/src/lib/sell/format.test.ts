import { describe, expect, it } from '@jest/globals';
import type { AttributeDefinition } from '@bholtav/validation';
import { categoryDetail } from '@/test-utils/sell-fixtures';
import {
  canRenew,
  formatDetailValue,
  formatLocality,
  formatPrice,
  localized,
  rupeesText,
} from './format';

const [brand, ram] = categoryDetail.attributes as AttributeDefinition[];
const yesNo = { yes: 'Yes', no: 'No' };
const NOW = Date.parse('2026-12-20T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

describe('format', () => {
  it('picks the UI language and falls back to English', () => {
    expect(localized({ en: 'Mobiles', hi: 'मोबाइल' }, 'hi')).toBe('मोबाइल');
    expect(localized({ en: 'Mobiles' }, 'hi')).toBe('Mobiles');
  });

  it('formats rupees with Indian grouping', () => {
    expect(formatPrice(12_500_000, 'en')).toBe('₹1,25,000');
    expect(rupeesText(2_500_000)).toBe('25000');
    expect(rupeesText(null)).toBe('');
  });

  it('shows category values with labels and units', () => {
    if (brand === undefined || ram === undefined) throw new Error('fixture');
    expect(formatDetailValue(brand, 'apple', 'en', yesNo)).toBe('Apple');
    expect(formatDetailValue(ram, 8, 'en', yesNo)).toBe('8 GB');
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
        yesNo,
      ),
    ).toBe('Yes');
  });

  it('offers renewal for expired listings and live ones about to expire', () => {
    expect(canRenew('expired', null, NOW)).toBe(true);
    expect(canRenew('active', new Date(NOW + 2 * DAY).toISOString(), NOW)).toBe(true);
    expect(canRenew('active', new Date(NOW + 10 * DAY).toISOString(), NOW)).toBe(false);
    expect(canRenew('draft', null, NOW)).toBe(false);
  });

  it('builds the area name from a geocoded address, never the street', () => {
    expect(
      formatLocality({ district: 'Koramangala', city: 'Bengaluru', region: 'Karnataka' }),
    ).toBe('Koramangala, Bengaluru');
    expect(formatLocality({ district: null, city: 'Pune', region: 'Maharashtra' })).toBe(
      'Pune, Maharashtra',
    );
    expect(formatLocality({ district: ' ', city: null, subregion: null, region: null })).toBeNull();
  });
});

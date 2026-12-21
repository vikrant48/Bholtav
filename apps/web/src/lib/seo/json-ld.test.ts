import { describe, expect, it } from 'vitest';
import { makePublicListing } from '@/test-utils/search';
import {
  breadcrumbJsonLd,
  productJsonLd,
  rupeesDecimal,
  schemaItemCondition,
  serializeJsonLd,
} from './json-ld';

const URL = 'https://bholtav.test/item/iphone-13-128-gb-0193b3a0-7c1e-7d2a-9f00-00000000d001';

describe('rupeesDecimal', () => {
  it('writes paise as rupees with two decimals, exactly', () => {
    expect(rupeesDecimal(3_500_000)).toBe('35000.00');
    expect(rupeesDecimal(150)).toBe('1.50');
    expect(rupeesDecimal(5)).toBe('0.05');
    expect(rupeesDecimal(10_000_000_000)).toBe('100000000.00');
  });

  it('refuses amounts that are not whole paise', () => {
    expect(() => rupeesDecimal(1.5)).toThrow(RangeError);
    expect(() => rupeesDecimal(-100)).toThrow(RangeError);
  });
});

describe('schemaItemCondition', () => {
  it('maps conditions to schema.org', () => {
    expect(schemaItemCondition('new')).toBe('https://schema.org/NewCondition');
    expect(schemaItemCondition('like_new')).toBe('https://schema.org/UsedCondition');
    expect(schemaItemCondition('good')).toBe('https://schema.org/UsedCondition');
    expect(schemaItemCondition('fair')).toBe('https://schema.org/UsedCondition');
    expect(schemaItemCondition('needs_repair')).toBe('https://schema.org/DamagedCondition');
  });
});

describe('productJsonLd', () => {
  it('describes the product and its offer with public data only', () => {
    const listing = makePublicListing();
    const data = productJsonLd(listing, { url: URL, categoryName: 'Mobile phones' });
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: listing.title,
      description: listing.description,
      image: listing.photos.map((photo) => photo.variants.large.url),
      sku: listing.id,
      productID: listing.id,
      url: URL,
      itemCondition: 'https://schema.org/UsedCondition',
      category: 'Mobile phones',
      offers: {
        '@type': 'Offer',
        url: URL,
        price: '35000.00',
        priceCurrency: 'INR',
        availability: 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/UsedCondition',
      },
    });
    const text = JSON.stringify(data);
    expect(text).not.toContain(String(listing.approxLocation.lat));
    expect(text).not.toContain('seller');
  });

  it('marks reserved and sold listings', () => {
    const offer = (status: 'reserved' | 'sold') =>
      productJsonLd(makePublicListing({ status }), { url: URL }).offers as Record<string, unknown>;
    expect(offer('reserved').availability).toBe('https://schema.org/LimitedAvailability');
    expect(offer('sold').availability).toBe('https://schema.org/SoldOut');
  });
});

describe('breadcrumbJsonLd', () => {
  it('numbers the items from 1', () => {
    expect(
      breadcrumbJsonLd([
        { name: 'Home', url: 'https://bholtav.test/' },
        { name: 'Mobiles', url: 'https://bholtav.test/c/mobiles' },
      ]),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://bholtav.test/' },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Mobiles',
          item: 'https://bholtav.test/c/mobiles',
        },
      ],
    });
  });
});

describe('serializeJsonLd', () => {
  it('cannot close the script element and still parses to the same value', () => {
    const value = { name: '</script><script>alert(1)</script> & more\u2028' };
    const text = serializeJsonLd(value);
    expect(text).not.toContain('<');
    expect(text).not.toContain('>');
    expect(text).not.toContain('&');
    expect(text).not.toContain('\u2028');
    expect(JSON.parse(text)).toEqual(value);
  });
});

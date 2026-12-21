import { CITIES } from '@bholtav/validation';
import { describe, expect, it } from 'vitest';
import { CATEGORY_TREE } from '@/test-utils/listings';
import {
  categorySitemapUrls,
  listingSitemapUrls,
  listingsSitemapPath,
  parseShardFile,
  sitemapIndexRefs,
  staticSitemapUrls,
} from './sitemaps';

const SITE = 'https://bholtav.test';
const TWO_CITIES = CITIES.slice(0, 2);

describe('parseShardFile', () => {
  it('reads shard files 0–255 only', () => {
    expect(parseShardFile('0.xml')).toBe(0);
    expect(parseShardFile('255.xml')).toBe(255);
    expect(parseShardFile('256.xml')).toBeNull();
    expect(parseShardFile('12')).toBeNull();
    expect(parseShardFile('-1.xml')).toBeNull();
    expect(parseShardFile('1a.xml')).toBeNull();
    expect(parseShardFile('1234.xml')).toBeNull();
  });

  it('round-trips with listingsSitemapPath', () => {
    expect(listingsSitemapPath(42)).toBe('/sitemaps/listings/42.xml');
    expect(parseShardFile('42.xml')).toBe(42);
  });
});

describe('sitemapIndexRefs', () => {
  it('lists the fixed files, then shards with listings in order with their lastmod', () => {
    const refs = sitemapIndexRefs(
      [
        { shard: 7, count: 3, lastModified: '2026-12-20T00:00:00.000Z' },
        { shard: 2, count: 1, lastModified: null },
        { shard: 9, count: 0, lastModified: null },
      ],
      SITE,
    );
    expect(refs).toEqual([
      { loc: `${SITE}/sitemaps/static.xml` },
      { loc: `${SITE}/sitemaps/categories.xml` },
      { loc: `${SITE}/sitemaps/listings/2.xml`, lastmod: null },
      { loc: `${SITE}/sitemaps/listings/7.xml`, lastmod: '2026-12-20T00:00:00.000Z' },
    ]);
  });
});

describe('staticSitemapUrls / categorySitemapUrls', () => {
  it('puts home, cities and top-level categories in the static file', () => {
    expect(staticSitemapUrls(CATEGORY_TREE, `${SITE}/`, TWO_CITIES).map((url) => url.loc)).toEqual([
      `${SITE}/`,
      `${SITE}/city/mumbai`,
      `${SITE}/city/delhi`,
      `${SITE}/c/mobiles`,
    ]);
  });

  it('puts sub-categories and city × top-level category pages in the category file', () => {
    expect(categorySitemapUrls(CATEGORY_TREE, SITE, TWO_CITIES).map((url) => url.loc)).toEqual([
      `${SITE}/c/mobile-phones`,
      `${SITE}/c/tablets`,
      `${SITE}/city/mumbai/mobiles`,
      `${SITE}/city/delhi/mobiles`,
    ]);
  });
});

describe('listingSitemapUrls', () => {
  it('links product pages with lastmod and the cover photo', () => {
    const urls = listingSitemapUrls(
      [
        {
          id: '0193B3A0-7C1E-7D2A-9F00-0000000000A1',
          title: 'iPhone 13 & case',
          updatedAt: '2026-12-20T10:00:00.000Z',
          imageUrl: 'https://cdn.test/a/large.webp',
        },
        {
          id: '0193b3a0-7c1e-7d2a-9f00-0000000000a2',
          title: 'पुरानी साइकिल',
          updatedAt: '2026-12-19T10:00:00.000Z',
          imageUrl: null,
        },
      ],
      SITE,
    );
    expect(urls[0]).toEqual({
      loc: `${SITE}/item/iphone-13-case-0193b3a0-7c1e-7d2a-9f00-0000000000a1`,
      lastmod: '2026-12-20T10:00:00.000Z',
      images: ['https://cdn.test/a/large.webp'],
    });
    expect(urls[1]?.loc).toBe(
      `${SITE}/item/${encodeURIComponent('पुरानी-साइकिल')}-0193b3a0-7c1e-7d2a-9f00-0000000000a2`,
    );
    expect(urls[1]?.images).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import {
  SITEMAP_SHARD_COUNT,
  sitemapListingsPageSchema,
  sitemapShardOf,
  sitemapShardParamSchema,
} from './seo.js';

describe('sitemapShardOf', () => {
  it('uses the last byte of the ID', () => {
    expect(sitemapShardOf('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f00')).toBe(0);
    expect(sitemapShardOf('0193f5a2-7c1e-7d40-9a51-3b2c4d5e6fff')).toBe(255);
    expect(sitemapShardOf('0193F5A2-7C1E-7D40-9A51-3B2C4D5E6F7A')).toBe(0x7a);
  });
});

describe('sitemapShardParamSchema', () => {
  it('accepts 0 to 255', () => {
    expect(sitemapShardParamSchema.parse('0')).toBe(0);
    expect(sitemapShardParamSchema.parse(String(SITEMAP_SHARD_COUNT - 1))).toBe(255);
  });

  it('refuses anything else', () => {
    for (const value of ['256', '-1', '1.5', 'a', '', '0001']) {
      expect(sitemapShardParamSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('sitemapListingsPageSchema', () => {
  it('parses a page', () => {
    const page = {
      items: [
        {
          id: '0193f5a2-7c1e-7d40-9a51-3b2c4d5e6f70',
          title: 'Table',
          updatedAt: '2026-12-20T10:00:00.000Z',
          imageUrl: null,
        },
      ],
      nextCursor: null,
    };
    expect(sitemapListingsPageSchema.parse(page)).toEqual(page);
  });
});

import { describe, expect, it } from 'vitest';
import { makePublicListing } from '@/test-utils/search';
import robots from '@/app/robots';
import { browseMetadata, productMetadata, trimDescription } from './metadata';
import { absoluteUrl, siteOrigin } from './site-url';

const URL = 'https://bholtav.test/item/iphone-13-128-gb-0193b3a0-7c1e-7d2a-9f00-00000000d001';

describe('trimDescription', () => {
  it('collapses whitespace and keeps short text as is', () => {
    expect(trimDescription('  Blue\n\n phone  ')).toBe('Blue phone');
  });

  it('cuts long text at a word boundary with an ellipsis', () => {
    const text = `${'word '.repeat(50)}end`;
    const trimmed = trimDescription(text, 30);
    expect(Array.from(trimmed).length).toBeLessThanOrEqual(30);
    expect(trimmed.endsWith('…')).toBe(true);
    expect(trimmed).not.toContain('wor…');
  });
});

describe('productMetadata', () => {
  it('builds title, description, canonical, Open Graph and Twitter card', () => {
    const listing = makePublicListing();
    const metadata = productMetadata(listing, { url: URL, price: '₹35,000', siteName: 'Bhavbol' });
    const photo = listing.photos[0]?.variants.large;
    expect(metadata.title).toBe('iPhone 13, 128 GB - ₹35,000');
    expect(metadata.description).toBe(listing.description);
    expect(metadata.alternates).toEqual({ canonical: URL });
    expect(metadata.openGraph).toEqual({
      title: 'iPhone 13, 128 GB - ₹35,000 | Bhavbol',
      description: listing.description,
      url: URL,
      siteName: 'Bhavbol',
      images: [{ url: photo?.url, width: photo?.width, height: photo?.height, alt: listing.title }],
    });
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', images: [photo?.url] });
    expect(metadata.robots).toBeUndefined();
  });

  it('keeps sold listings out of the index', () => {
    const metadata = productMetadata(makePublicListing({ status: 'sold' }), {
      url: URL,
      price: '₹35,000',
      siteName: 'Bhavbol',
    });
    expect(metadata.robots).toEqual({ index: false, follow: true });
  });

  it('uses a small card without photos', () => {
    const metadata = productMetadata(makePublicListing({ photos: [] }), {
      url: URL,
      price: '₹35,000',
      siteName: 'Bhavbol',
    });
    expect(metadata.twitter).toMatchObject({ card: 'summary' });
  });
});

describe('browseMetadata', () => {
  it('sets a canonical URL without filters and Open Graph', () => {
    const metadata = browseMetadata({
      title: 'Mobiles for sale',
      description: 'Buy used mobiles.',
      url: 'https://bholtav.test/c/mobiles',
      siteName: 'Bhavbol',
    });
    expect(metadata.title).toBe('Mobiles for sale');
    expect(metadata.alternates).toEqual({ canonical: 'https://bholtav.test/c/mobiles' });
    expect(metadata.openGraph).toMatchObject({
      type: 'website',
      title: 'Mobiles for sale | Bhavbol',
      url: 'https://bholtav.test/c/mobiles',
    });
  });
});

describe('site URLs and robots', () => {
  it('builds absolute URLs without double slashes', () => {
    expect(siteOrigin('https://bholtav.test/')).toBe('https://bholtav.test');
    expect(absoluteUrl('/', 'https://bholtav.test/')).toBe('https://bholtav.test/');
    expect(absoluteUrl('/c/mobiles', 'https://bholtav.test')).toBe(
      'https://bholtav.test/c/mobiles',
    );
  });

  it('robots.txt allows public pages, blocks search and account pages, and names the index', () => {
    const result = robots();
    expect(result.rules).toEqual({
      userAgent: '*',
      allow: '/',
      disallow: [
        '/search',
        '/sell',
        '/my-listings',
        '/profile',
        '/login',
        '/forgot-password',
        '/reset-password',
        '/chats',
        '/favorites',
        '/saved-searches',
        '/alerts',
        '/recently-viewed',
        '/settings',
        '/orders',
        '/pay',
        '/v1/',
      ],
    });
    expect(result.sitemap).toBe(absoluteUrl('/sitemap.xml'));
  });
});

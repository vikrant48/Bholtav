import { describe, expect, it } from 'vitest';
import { escapeXml, sitemapIndexXml, urlsetXml, xmlResponse } from './xml';

describe('escapeXml', () => {
  it('escapes the five XML special characters', () => {
    expect(escapeXml(`a & b < c > d " e ' f`)).toBe('a &amp; b &lt; c &gt; d &quot; e &apos; f');
  });

  it('drops characters XML 1.0 does not allow and keeps tabs, newlines and Hindi', () => {
    expect(escapeXml('ok\u0000\u0008\u000b\u001f\tok\nमोबाइल')).toBe('ok\tok\nमोबाइल');
  });
});

describe('urlsetXml', () => {
  it('writes urls with lastmod and no image namespace when there are no images', () => {
    const xml = urlsetXml([
      { loc: 'https://bholtav.test/', lastmod: '2026-12-20T00:00:00.000Z' },
      { loc: 'https://bholtav.test/c/mobiles?a=1&b=2' },
    ]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset')).toBe(true);
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(xml).not.toContain('xmlns:image');
    expect(xml).toContain(
      '<url><loc>https://bholtav.test/</loc><lastmod>2026-12-20T00:00:00.000Z</lastmod></url>',
    );
    expect(xml).toContain('<loc>https://bholtav.test/c/mobiles?a=1&amp;b=2</loc>');
    expect(xml.trimEnd().endsWith('</urlset>')).toBe(true);
  });

  it('adds the image extension and escapes image URLs', () => {
    const xml = urlsetXml([
      { loc: 'https://bholtav.test/item/a-1', images: ['https://cdn.test/a.webp?x=1&y=2'] },
    ]);
    expect(xml).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
    expect(xml).toContain(
      '<image:image><image:loc>https://cdn.test/a.webp?x=1&amp;y=2</image:loc></image:image>',
    );
  });

  it('never lets a value close an element', () => {
    const xml = urlsetXml([{ loc: 'https://bholtav.test/</loc><evil>' }]);
    expect(xml).not.toContain('<evil>');
  });
});

describe('sitemapIndexXml', () => {
  it('lists sitemaps with an optional lastmod', () => {
    const xml = sitemapIndexXml([
      { loc: 'https://bholtav.test/sitemaps/static.xml' },
      { loc: 'https://bholtav.test/sitemaps/listings/3.xml', lastmod: '2026-12-19T00:00:00Z' },
      { loc: 'https://bholtav.test/sitemaps/listings/4.xml', lastmod: null },
    ]);
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain('<sitemap><loc>https://bholtav.test/sitemaps/static.xml</loc></sitemap>');
    expect(xml).toContain(
      '<sitemap><loc>https://bholtav.test/sitemaps/listings/3.xml</loc><lastmod>2026-12-19T00:00:00Z</lastmod></sitemap>',
    );
    expect(xml).toContain(
      '<sitemap><loc>https://bholtav.test/sitemaps/listings/4.xml</loc></sitemap>',
    );
  });
});

describe('xmlResponse', () => {
  it('is cacheable XML on success and uncached otherwise', async () => {
    const ok = xmlResponse('<x/>');
    expect(ok.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(ok.headers.get('cache-control')).toContain('s-maxage=3600');
    expect(await ok.text()).toBe('<x/>');
    const failed = xmlResponse('<x/>', 503);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });
});

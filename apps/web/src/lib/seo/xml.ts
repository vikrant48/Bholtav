/*
 * Tiny XML writer for the sitemaps (sitemaps.org protocol + Google's image extension). Every value
 * is escaped, and characters XML 1.0 does not allow are dropped, so a listing title can never break
 * the document.
 */

// Tab, newline and carriage return are the only control characters XML 1.0 allows.
const INVALID_XML_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/** Text or attribute value safe to put inside XML. */
export function escapeXml(value: string): string {
  return value.replace(INVALID_XML_CHARS, '').replace(/[&<>"']/g, (char) => ENTITIES[char] ?? '');
}

/** One `<url>` of a sitemap. */
export interface SitemapUrl {
  readonly loc: string;
  /** W3C datetime (an ISO timestamp). */
  readonly lastmod?: string | null;
  /** Image URLs (Google image sitemap extension). */
  readonly images?: readonly string[];
}

/** One `<sitemap>` of a sitemap index. */
export interface SitemapRef {
  readonly loc: string;
  readonly lastmod?: string | null;
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1';

function element(name: string, value: string): string {
  return `<${name}>${escapeXml(value)}</${name}>`;
}

function lastmodElement(lastmod: string | null | undefined): string {
  return lastmod === undefined || lastmod === null ? '' : element('lastmod', lastmod);
}

/** A `<urlset>` document. */
export function urlsetXml(urls: readonly SitemapUrl[]): string {
  const withImages = urls.some((url) => (url.images?.length ?? 0) > 0);
  const namespaces = withImages
    ? `xmlns="${SITEMAP_NS}" xmlns:image="${IMAGE_NS}"`
    : `xmlns="${SITEMAP_NS}"`;
  const body = urls
    .map((url) => {
      const images = (url.images ?? [])
        .map((image) => `<image:image>${element('image:loc', image)}</image:image>`)
        .join('');
      return `<url>${element('loc', url.loc)}${lastmodElement(url.lastmod)}${images}</url>`;
    })
    .join('\n');
  return `${XML_DECLARATION}\n<urlset ${namespaces}>\n${body}\n</urlset>\n`;
}

/** A `<sitemapindex>` document. */
export function sitemapIndexXml(refs: readonly SitemapRef[]): string {
  const body = refs
    .map((ref) => `<sitemap>${element('loc', ref.loc)}${lastmodElement(ref.lastmod)}</sitemap>`)
    .join('\n');
  return `${XML_DECLARATION}\n<sitemapindex xmlns="${SITEMAP_NS}">\n${body}\n</sitemapindex>\n`;
}

/** Seconds a CDN may keep a sitemap (browsers revalidate). */
export const SITEMAP_CACHE_SECONDS = 3600;

/** An XML response that CDNs may cache for an hour. */
export function xmlResponse(xml: string, status = 200): Response {
  return new Response(xml, {
    status,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control':
        status === 200
          ? `public, max-age=0, s-maxage=${String(SITEMAP_CACHE_SECONDS)}, stale-while-revalidate=86400`
          : 'no-store',
    },
  });
}

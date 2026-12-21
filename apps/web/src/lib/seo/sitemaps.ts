import {
  categoryPath,
  CITIES,
  cityPath,
  listingPath,
  sitemapShardParamSchema,
  type CategoryTreeNode,
  type City,
  type SitemapListingsPage,
  type SitemapShards,
} from '@bholtav/validation';
import { absoluteUrl } from './site-url';
import type { SitemapRef, SitemapUrl } from './xml';

/*
 * The split sitemaps (Step 12):
 *
 *   /sitemap.xml                     index of the files below
 *   /sitemaps/static.xml             home, city pages and top-level category pages
 *   /sitemaps/categories.xml         sub-category pages and city × top-level category pages
 *   /sitemaps/listings/<shard>.xml   active listings of one shard (0–255, see SITEMAP_SHARD_COUNT)
 *
 * Each page is listed once. Search pages (/search) are never listed (and not indexed).
 */

export const STATIC_SITEMAP_PATH = '/sitemaps/static.xml';
export const CATEGORIES_SITEMAP_PATH = '/sitemaps/categories.xml';

export function listingsSitemapPath(shard: number): string {
  return `/sitemaps/listings/${String(shard)}.xml`;
}

/** The shard of a `/sitemaps/listings/<shard>.xml` path segment (`"12.xml"`), or null. */
export function parseShardFile(segment: string): number | null {
  const match = /^(\d{1,3})\.xml$/.exec(segment);
  if (match?.[1] === undefined) return null;
  const parsed = sitemapShardParamSchema.safeParse(match[1]);
  return parsed.success ? parsed.data : null;
}

/** Entries of the sitemap index: the two fixed files, then every shard that has listings. */
export function sitemapIndexRefs(shards: SitemapShards['shards'], siteUrl?: string): SitemapRef[] {
  return [
    { loc: absoluteUrl(STATIC_SITEMAP_PATH, siteUrl) },
    { loc: absoluteUrl(CATEGORIES_SITEMAP_PATH, siteUrl) },
    ...shards
      .filter((entry) => entry.count > 0)
      .sort((a, b) => a.shard - b.shard)
      .map((entry) => ({
        loc: absoluteUrl(listingsSitemapPath(entry.shard), siteUrl),
        lastmod: entry.lastModified,
      })),
  ];
}

/** Home, every city page and every top-level category page. */
export function staticSitemapUrls(
  tree: readonly CategoryTreeNode[],
  siteUrl?: string,
  cities: readonly City[] = CITIES,
): SitemapUrl[] {
  return [
    { loc: absoluteUrl('/', siteUrl) },
    ...cities.map((city) => ({ loc: absoluteUrl(cityPath(city.slug), siteUrl) })),
    ...tree.map((top) => ({ loc: absoluteUrl(categoryPath(top.slug), siteUrl) })),
  ];
}

/** Every sub-category page, then every city × top-level category page. */
export function categorySitemapUrls(
  tree: readonly CategoryTreeNode[],
  siteUrl?: string,
  cities: readonly City[] = CITIES,
): SitemapUrl[] {
  const subCategories = tree.flatMap((top) =>
    top.children.map((child) => ({ loc: absoluteUrl(categoryPath(child.slug), siteUrl) })),
  );
  const cityCategories = cities.flatMap((city) =>
    tree.map((top) => ({ loc: absoluteUrl(cityPath(city.slug, top.slug), siteUrl) })),
  );
  return [...subCategories, ...cityCategories];
}

/** Product pages of one shard page, with their cover photo for the image extension. */
export function listingSitemapUrls(
  items: SitemapListingsPage['items'],
  siteUrl?: string,
): SitemapUrl[] {
  return items.map((item) => ({
    loc: absoluteUrl(listingPath(item), siteUrl),
    lastmod: item.updatedAt,
    ...(item.imageUrl === null ? {} : { images: [item.imageUrl] }),
  }));
}

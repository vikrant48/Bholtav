/*
 * Paths of the public (indexable) website pages (Step 12). Shared so the website, the sitemaps
 * and the apps' Share button build the same links. Paths are part of the public contract: once
 * shipped, old forms must keep working (redirect) if they ever change.
 *
 *   /item/<title-slug>-<listing id>      product page
 *   /c/<category slug>                   category browse
 *   /city/<city slug>                    city browse
 *   /city/<city slug>/<category slug>    city + category browse
 *   /search?…                            search (not indexed)
 */

const UUID_AT_END = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const MAX_SLUG_LENGTH = 60;

/**
 * URL slug of a listing title: lower case, words joined by "-", letters of any script kept
 * (Hindi titles stay readable), at most 60 characters. "item" when nothing is left.
 */
export function listingSlug(title: string): string {
  const words = title
    .normalize('NFC')
    .toLowerCase()
    // Keep letters, combining marks (Devanagari vowel signs) and digits; everything else splits.
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length > 0);
  let slug = '';
  for (const word of words) {
    const next = slug.length === 0 ? word : `${slug}-${word}`;
    if (next.length > MAX_SLUG_LENGTH) break;
    slug = next;
  }
  return slug.length > 0 ? slug : 'item';
}

/** The product page path of a listing. */
export function listingPath(listing: { readonly id: string; readonly title: string }): string {
  return `/item/${encodeURIComponent(listingSlug(listing.title))}-${listing.id.toLowerCase()}`;
}

/** The listing ID at the end of a product page path segment (already URL-decoded), or null. */
export function listingIdFromSlug(segment: string): string | null {
  const match = UUID_AT_END.exec(segment);
  return match?.[1]?.toLowerCase() ?? null;
}

export function categoryPath(categorySlug: string): string {
  return `/c/${categorySlug}`;
}

export function cityPath(citySlug: string, categorySlug?: string): string {
  return categorySlug === undefined ? `/city/${citySlug}` : `/city/${citySlug}/${categorySlug}`;
}

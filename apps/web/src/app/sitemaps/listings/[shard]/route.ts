import type { SitemapListingsPage } from '@bholtav/validation';
import { listingSitemapUrls, parseShardFile } from '@/lib/seo/sitemaps';
import { urlsetXml, xmlResponse } from '@/lib/seo/xml';
import { getSitemapListingsPage } from '@/lib/server/api';

/** Safety stop: a shard holds far fewer pages than this (≈39,000 listings / 5,000 per page). */
const MAX_PAGES = 20;

/**
 * `/sitemaps/listings/<shard>.xml` (shard 0–255): every active listing of the shard, read page by
 * page from the API, with its cover photo (image sitemap extension).
 */
export async function GET(
  _request: Request,
  { params }: RouteContext<'/sitemaps/listings/[shard]'>,
): Promise<Response> {
  const shard = parseShardFile((await params).shard);
  if (shard === null) return new Response('Not found', { status: 404 });

  const items: SitemapListingsPage['items'] = [];
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const result: SitemapListingsPage = await getSitemapListingsPage(shard, cursor);
      items.push(...result.items);
      cursor = result.nextCursor;
      if (cursor === null) break;
    }
  } catch {
    return xmlResponse(urlsetXml([]), 503);
  }
  return xmlResponse(urlsetXml(listingSitemapUrls(items)));
}

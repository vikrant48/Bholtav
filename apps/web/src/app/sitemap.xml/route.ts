import { sitemapIndexRefs } from '@/lib/seo/sitemaps';
import { sitemapIndexXml, xmlResponse } from '@/lib/seo/xml';
import { getSitemapShards } from '@/lib/server/api';

/**
 * `/sitemap.xml`: the sitemap index (static pages, category pages, then one file per listing
 * shard that has listings). Without the API the fixed files are still listed.
 */
export async function GET(): Promise<Response> {
  const shards = await getSitemapShards()
    .then((result) => result.shards)
    .catch(() => null);
  if (shards === null) return xmlResponse(sitemapIndexXml(sitemapIndexRefs([])), 503);
  return xmlResponse(sitemapIndexXml(sitemapIndexRefs(shards)));
}

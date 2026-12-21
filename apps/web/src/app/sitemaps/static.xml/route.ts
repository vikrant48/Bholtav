import { staticSitemapUrls } from '@/lib/seo/sitemaps';
import { urlsetXml, xmlResponse } from '@/lib/seo/xml';
import { getCategoryTree } from '@/lib/server/api';

/** `/sitemaps/static.xml`: home, city pages and top-level category pages. */
export async function GET(): Promise<Response> {
  const tree = await getCategoryTree().catch(() => null);
  if (tree === null) return xmlResponse(urlsetXml(staticSitemapUrls([])), 503);
  return xmlResponse(urlsetXml(staticSitemapUrls(tree)));
}

import { categorySitemapUrls } from '@/lib/seo/sitemaps';
import { urlsetXml, xmlResponse } from '@/lib/seo/xml';
import { getCategoryTree } from '@/lib/server/api';

/** `/sitemaps/categories.xml`: sub-category pages and city × top-level category pages. */
export async function GET(): Promise<Response> {
  const tree = await getCategoryTree().catch(() => null);
  if (tree === null) return xmlResponse(urlsetXml([]), 503);
  return xmlResponse(urlsetXml(categorySitemapUrls(tree)));
}

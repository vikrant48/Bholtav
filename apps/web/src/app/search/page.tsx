import type { CategoryTreeNode } from '@bholtav/validation';
import { parseSearchState, parseSearchView } from '@/lib/browse/search-url';
import { pageMetadata } from '@/lib/i18n/metadata';
import { getCategoryTree } from '@/lib/server/api';
import { getBuyerLocation } from '@/lib/server/buyer-location';
import { SearchScreen } from '@/screens/SearchScreen';

// Search result pages are endless variations of the browse pages: never indexed (robots.txt
// also disallows /search).
export const generateMetadata = pageMetadata('tabs.search', { noindex: true });

/** `/search?q=…&category=…`: everything comes from the query string (shareable links). */
export default async function SearchPage({ searchParams }: PageProps<'/search'>) {
  const raw = await searchParams;
  const [location, categories] = await Promise.all([
    getBuyerLocation(),
    getCategoryTree().catch((): CategoryTreeNode[] => []),
  ]);
  return (
    <SearchScreen
      initialState={parseSearchState(raw)}
      initialView={parseSearchView(raw)}
      categories={categories}
      buyerLocation={location}
    />
  );
}

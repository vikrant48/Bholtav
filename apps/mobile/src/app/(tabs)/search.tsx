import { listingSlug } from '@bholtav/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { routeParamsPatch } from '@/lib/buy/search-state';
import { SearchScreen } from '@/screens/search-screen';

/** Search tab: the search lives in the route parameters (`/search?q=…&category=…`). */
export default function SearchRoute() {
  const params = useLocalSearchParams();
  return (
    <SearchScreen
      params={params}
      onParamsChange={(next) => {
        router.setParams(routeParamsPatch(params, next));
      }}
      onOpenListing={(listing) => {
        router.push({
          pathname: '/item/[slug]',
          params: { slug: `${listingSlug(listing.title)}-${listing.id}` },
        });
      }}
    />
  );
}

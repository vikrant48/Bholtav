import { listingSlug } from '@bholtav/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { routeParamsPatch } from '@/lib/buy/search-state';
import { SearchScreen } from '@/screens/search-screen';

/** Category browse (`/c/<slug>`, the website's path too): results of the category and below. */
export default function CategoryRoute() {
  const params = useLocalSearchParams<{ slug: string }>();
  return (
    <SearchScreen
      key={params.slug}
      params={params}
      categorySlug={params.slug}
      onParamsChange={(next) => {
        router.setParams(routeParamsPatch(params, next));
      }}
      onOpenCategory={(slug) => {
        router.push({ pathname: '/c/[slug]', params: { slug } });
      }}
      onOpenListing={(listing) => {
        router.push({
          pathname: '/item/[slug]',
          params: { slug: `${listingSlug(listing.title)}-${listing.id}` },
        });
      }}
      onBack={() => {
        if (router.canGoBack()) router.back();
        else router.replace('/');
      }}
    />
  );
}

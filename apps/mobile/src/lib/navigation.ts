import { listingSlug } from '@bholtav/validation';
import { router } from 'expo-router';

/** Opens a listing's product page (`/item/<title-slug>-<id>`). */
export function openListing(listing: { id: string; title: string }): void {
  router.push({
    pathname: '/item/[slug]',
    params: { slug: `${listingSlug(listing.title)}-${listing.id}` },
  });
}

/** Opens the Search tab with these search parameters. */
export function openSearch(params: Record<string, string>): void {
  router.navigate({ pathname: '/search', params });
}

/** Back, or Home when there is nothing to go back to (opened from a link). */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

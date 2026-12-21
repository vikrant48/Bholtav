import {
  type Coordinates,
  feedHome,
  type HomeFeed,
  type ListingSearchResult,
  listingsGetPublic,
  type PublicListing,
  searchListings,
} from '@bholtav/api-client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { unwrap } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

export const buyKeys = {
  feed: (location: Coordinates | null) => ['feed', 'home', location] as const,
  search: (params: Readonly<Record<string, string>>) => ['search', 'listings', params] as const,
  listing: (id: string, location: Coordinates | null) => ['listing', id, location] as const,
};

function locationQuery(location: Coordinates | null): { lat?: string; lng?: string } {
  return location === null ? {} : { lat: String(location.lat), lng: String(location.lng) };
}

/**
 * GET /v1/feed/home for a location (null: the API uses the profile's default location, if any).
 * Search results change often: kept fresh for 1 minute.
 */
export function useHomeFeed(location: Coordinates | null) {
  const { manager } = useServices();
  return useQuery({
    queryKey: buyKeys.feed(location),
    queryFn: (): Promise<HomeFeed> =>
      unwrap(feedHome({ client: manager.client, query: locationQuery(location) })),
    staleTime: 60_000,
  });
}

/**
 * Search results page by page (cursor pagination). `params` come from toApiParams (built with
 * toListingSearchParams). The generated query type cannot describe the `attr.<key>` category
 * field filters; a plain string record is accepted as it, and the API validates every parameter
 * with the same schema that built them.
 */
export function useListingSearch(params: Readonly<Record<string, string>>) {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: buyKeys.search(params),
    queryFn: ({ pageParam }): Promise<ListingSearchResult> =>
      unwrap(
        searchListings({
          client: manager.client,
          query: {
            ...params,
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: 60_000,
  });
}

/** A public listing (GET /v1/listings/{id}); the buyer's location gives `distanceKm`. */
export function usePublicListing(id: string | null, location: Coordinates | null) {
  const { manager } = useServices();
  return useQuery({
    queryKey: buyKeys.listing(id ?? '', location),
    queryFn: (): Promise<PublicListing> =>
      unwrap(
        listingsGetPublic({
          client: manager.client,
          path: { id: id ?? '' },
          query: locationQuery(location),
        }),
      ),
    enabled: id !== null,
    staleTime: 60_000,
  });
}

import {
  type CategoryDetail,
  type CategoryList,
  type Client,
  categoriesGet,
  categoriesList,
  listingsCreate,
  listingsDelete,
  listingsMarkSold,
  listingsPublish,
  listingsRenew,
  listingsUpdate,
  type MyListing,
  type MyListingsPage,
  myListingsGet,
  myListingsList,
  type WriteListingRequest,
} from '@bholtav/api-client';
import type { ListingPatch } from '@bholtav/validation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api-error';
import { useServices } from '@/lib/services';

/** Status tabs of "My listings" (`all` = no filter). */
export const MY_LISTINGS_TABS = [
  'all',
  'draft',
  'pending_review',
  'active',
  'reserved',
  'sold',
  'expired',
  'rejected',
] as const;
export type MyListingsTab = (typeof MY_LISTINGS_TABS)[number];

export function isMyListingsTab(value: unknown): value is MyListingsTab {
  return typeof value === 'string' && (MY_LISTINGS_TABS as readonly string[]).includes(value);
}

export const listingKeys = {
  /** Every list of the seller's listings ("My listings" tabs, drafts on the Sell tab). */
  lists: ['me', 'listings'] as const,
  list: (tab: MyListingsTab) => ['me', 'listings', 'tab', tab] as const,
  drafts: ['me', 'listings', 'drafts'] as const,
  /** One listing with its private fields (the wizard). */
  detail: (id: string) => ['me', 'listing', id] as const,
};

export const categoryKeys = {
  tree: ['categories'] as const,
  detail: (id: string) => ['categories', id] as const,
};

/** The result of a generated SDK call, as far as `unwrap` needs it. */
interface SdkResult<T> {
  data?: T | undefined;
  error?: unknown;
  response?: Response | undefined;
}

/** The data of a successful call; otherwise throws an ApiRequestError with the error body. */
export async function unwrap<T>(pending: Promise<SdkResult<T>>): Promise<T> {
  const { data, error, response } = await pending;
  if (response?.ok === true && data !== undefined) return data;
  throw new ApiRequestError(error, response?.status);
}

/** For calls without a response body (204). */
export async function unwrapEmpty(pending: Promise<SdkResult<unknown>>): Promise<void> {
  const { error, response } = await pending;
  if (response?.ok === true) return;
  throw new ApiRequestError(error, response?.status);
}

export function createListing(client: Client, body: WriteListingRequest): Promise<MyListing> {
  return unwrap(listingsCreate({ client, body }));
}

export function updateListing(client: Client, id: string, patch: ListingPatch): Promise<MyListing> {
  return unwrap(listingsUpdate({ client, path: { id }, body: patch }));
}

export function publishListing(client: Client, id: string): Promise<MyListing> {
  return unwrap(listingsPublish({ client, path: { id } }));
}

export function markListingSold(client: Client, id: string): Promise<MyListing> {
  return unwrap(listingsMarkSold({ client, path: { id } }));
}

export function renewListing(client: Client, id: string): Promise<MyListing> {
  return unwrap(listingsRenew({ client, path: { id } }));
}

export function deleteListing(client: Client, id: string): Promise<void> {
  return unwrapEmpty(listingsDelete({ client, path: { id } }));
}

function hasProcessingMedia(listing: MyListing | undefined): boolean {
  if (listing === undefined) return false;
  const media = listing.video === null ? listing.photos : [...listing.photos, listing.video];
  return media.some((item) => item.status === 'processing' || item.status === 'pending_upload');
}

/** How often an open listing is reloaded while one of its photos or its video is processed. */
const PROCESSING_POLL_MS = 5000;

/** The category tree (GET /v1/categories). Changes rarely: cached for 10 minutes. */
export function useCategoryTree() {
  const { manager } = useServices();
  return useQuery({
    queryKey: categoryKeys.tree,
    queryFn: (): Promise<CategoryList> => unwrap(categoriesList({ client: manager.client })),
    staleTime: 10 * 60_000,
  });
}

/** One category with its merged attribute schema (the listing's dynamic fields). */
export function useCategoryDetail(categoryId: string | null) {
  const { manager } = useServices();
  return useQuery({
    queryKey: categoryKeys.detail(categoryId ?? ''),
    queryFn: (): Promise<CategoryDetail> =>
      unwrap(categoriesGet({ client: manager.client, path: { ref: categoryId ?? '' } })),
    enabled: categoryId !== null,
    staleTime: 10 * 60_000,
  });
}

/** One of the seller's listings; reloaded every few seconds while media is being processed. */
export function useMyListing(id: string) {
  const { manager } = useServices();
  return useQuery({
    queryKey: listingKeys.detail(id),
    queryFn: (): Promise<MyListing> =>
      unwrap(myListingsGet({ client: manager.client, path: { id } })),
    refetchInterval: (query) => (hasProcessingMedia(query.state.data) ? PROCESSING_POLL_MS : false),
  });
}

const PAGE_SIZE = '20';

/** "My listings" for one status tab, page by page (cursor pagination). */
export function useMyListingsPages(tab: MyListingsTab) {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: listingKeys.list(tab),
    queryFn: ({ pageParam }): Promise<MyListingsPage> =>
      unwrap(
        myListingsList({
          client: manager.client,
          query: {
            limit: PAGE_SIZE,
            ...(tab === 'all' ? {} : { status: tab }),
            ...(pageParam === null ? {} : { cursor: pageParam }),
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/** The latest drafts, for "Continue a draft" on the Sell tab. */
export function useLatestDrafts() {
  const { manager } = useServices();
  return useQuery({
    queryKey: listingKeys.drafts,
    queryFn: (): Promise<MyListingsPage> =>
      unwrap(myListingsList({ client: manager.client, query: { status: 'draft', limit: '5' } })),
  });
}

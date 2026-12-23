import {
  type FavoritesPage,
  type FavoriteStatus,
  favoritesList,
  favoritesRemove,
  favoritesSave,
  favoritesStatus,
  type NotificationsPage,
  notificationsList,
  notificationsMarkRead,
  notificationsUnreadCount,
  type RecentlyViewedList,
  recentlyViewedClear,
  recentlyViewedList,
  recentlyViewedRecord,
  type SavedSearch,
  type SavedSearchList,
  savedSearchesCreate,
  savedSearchesDelete,
  savedSearchesList,
  savedSearchesMarkSeen,
  savedSearchesUpdate,
  type UnreadCount,
} from '@bholtav/api-client';
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useAuth } from '@/lib/auth/auth-context';
import { unwrap, unwrapEmpty } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

/** The API takes at most this many IDs per favourites status call. */
export const FAVORITE_STATUS_BATCH = 50;

/** The unread alert count is asked for again this often while a screen showing it is open. */
export const UNREAD_POLL_MS = 60_000;

export const savedKeys = {
  favorites: ['me', 'favorites'] as const,
  favoritesPages: ['me', 'favorites', 'pages'] as const,
  /** Saved state of a set of listings (sorted IDs, so the same set shares one entry). */
  favoriteStatus: (ids: readonly string[]) => ['me', 'favorites', 'status', ids] as const,
  savedSearches: ['me', 'saved-searches'] as const,
  notifications: ['me', 'notifications'] as const,
  notificationPages: ['me', 'notifications', 'pages'] as const,
  unreadCount: ['me', 'notifications', 'unread-count'] as const,
  recentlyViewed: ['me', 'recently-viewed'] as const,
};

function useSignedIn(): boolean {
  return useAuth().status === 'signed-in';
}

// ── Favourites ─────────────────────────────────────────────────────────────

/** The caller's favourites, newest first (cursor pagination). */
export function useFavoritesPages() {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: savedKeys.favoritesPages,
    queryFn: ({ pageParam }): Promise<FavoritesPage> =>
      unwrap(
        favoritesList({
          client: manager.client,
          query: pageParam === null ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: useSignedIn(),
  });
}

/**
 * Which of the listings in `pages` the caller has saved: one call per page of results (at most
 * 50 IDs each; more are cut), so loading another page asks only about that page. Signed-out
 * viewers get nothing (no call).
 */
export function useFavoriteStatus(pages: readonly (readonly string[])[]): ReadonlySet<string> {
  const { manager } = useServices();
  const signedIn = useSignedIn();
  const batches = pages
    .map((ids) => [...new Set(ids)].sort().slice(0, FAVORITE_STATUS_BATCH))
    .filter((ids) => ids.length > 0);
  return useQueries({
    queries: batches.map((ids) => ({
      queryKey: savedKeys.favoriteStatus(ids),
      queryFn: (): Promise<FavoriteStatus> =>
        unwrap(favoritesStatus({ client: manager.client, query: { ids: ids.join(',') } })),
      enabled: signedIn,
      staleTime: 60_000,
    })),
    combine: (results) =>
      new Set(results.flatMap((result) => result.data?.savedIds ?? [])) as ReadonlySet<string>,
  });
}

/** Sets the saved state of `listingId` in every cached status entry that includes it. */
function setCachedSaved(queryClient: QueryClient, listingId: string, saved: boolean): void {
  queryClient.setQueriesData<FavoriteStatus>(
    { queryKey: [...savedKeys.favorites, 'status'] },
    (current) => {
      if (current === undefined) return current;
      const others = current.savedIds.filter((id) => id !== listingId);
      return { savedIds: saved ? [...others, listingId] : others };
    },
  );
}

/**
 * Saves or removes a favourite. The heart changes at once (optimistic); on an error the old
 * state comes back and the error goes to `onError`.
 */
export function useToggleFavorite(options: { onError?: (error: unknown) => void } = {}) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ listingId, save }: { listingId: string; save: boolean }) =>
      unwrapEmpty(
        save
          ? favoritesSave({ client: manager.client, path: { listingId } })
          : favoritesRemove({ client: manager.client, path: { listingId } }),
      ),
    onMutate: async ({ listingId, save }) => {
      await queryClient.cancelQueries({ queryKey: [...savedKeys.favorites, 'status'] });
      setCachedSaved(queryClient, listingId, save);
    },
    onError: (error, { listingId, save }) => {
      setCachedSaved(queryClient, listingId, !save);
      options.onError?.(error);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: savedKeys.favorites });
    },
  });
}

// ── Saved searches ─────────────────────────────────────────────────────────

/** The caller's saved searches (at most 20, newest first, with their new-item counts). */
export function useSavedSearches() {
  const { manager } = useServices();
  return useQuery({
    queryKey: savedKeys.savedSearches,
    queryFn: (): Promise<SavedSearchList> => unwrap(savedSearchesList({ client: manager.client })),
    enabled: useSignedIn(),
  });
}

export function useCreateSavedSearch() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name: string;
      params: Record<string, string>;
      alertsEnabled: boolean;
    }): Promise<SavedSearch> => unwrap(savedSearchesCreate({ client: manager.client, body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: savedKeys.savedSearches });
    },
  });
}

export function useUpdateSavedSearch() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: { name?: string; alertsEnabled?: boolean };
    }): Promise<SavedSearch> =>
      unwrap(savedSearchesUpdate({ client: manager.client, path: { id }, body: patch })),
    onSuccess: (updated) => {
      queryClient.setQueryData<SavedSearchList>(savedKeys.savedSearches, (current) =>
        current === undefined
          ? current
          : { items: current.items.map((item) => (item.id === updated.id ? updated : item)) },
      );
    },
  });
}

export function useDeleteSavedSearch() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      unwrapEmpty(savedSearchesDelete({ client: manager.client, path: { id } })),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<SavedSearchList>(savedKeys.savedSearches, (current) =>
        current === undefined ? current : { items: current.items.filter((item) => item.id !== id) },
      );
    },
  });
}

/** Marks a saved search's new items as seen (its "N new" badge goes away). Errors are ignored. */
export function useMarkSavedSearchSeen() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      unwrapEmpty(savedSearchesMarkSeen({ client: manager.client, path: { id } })),
    onMutate: (id) => {
      queryClient.setQueryData<SavedSearchList>(savedKeys.savedSearches, (current) =>
        current === undefined
          ? current
          : {
              items: current.items.map((item) =>
                item.id === id ? { ...item, newMatchCount: 0 } : item,
              ),
            },
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: savedKeys.savedSearches });
    },
  });
}

// ── Alerts (in-app notifications) ──────────────────────────────────────────

export function useNotificationPages() {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: savedKeys.notificationPages,
    queryFn: ({ pageParam }): Promise<NotificationsPage> =>
      unwrap(
        notificationsList({
          client: manager.client,
          query: pageParam === null ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: useSignedIn(),
  });
}

/**
 * The number of unread alerts. Updated live by `notification:created` on the realtime connection
 * (Step 16); also asked for again every minute while shown (`poll`), in case the connection is
 * down. `enabled: false` skips the request (the count is then 0 until another screen loads it).
 */
export function useUnreadCount({
  poll = true,
  enabled = true,
}: { poll?: boolean; enabled?: boolean } = {}): number {
  const { manager } = useServices();
  const count = useQuery({
    queryKey: savedKeys.unreadCount,
    queryFn: (): Promise<UnreadCount> =>
      unwrap(notificationsUnreadCount({ client: manager.client })),
    enabled: useSignedIn() && enabled,
    refetchInterval: poll ? UNREAD_POLL_MS : false,
    refetchIntervalInBackground: false,
  });
  return count.data?.unreadCount ?? 0;
}

export function useMarkNotificationsRead() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { ids: string[] } | { all: true }) =>
      unwrapEmpty(notificationsMarkRead({ client: manager.client, body })),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: savedKeys.notifications });
    },
  });
}

// ── Recently viewed ────────────────────────────────────────────────────────

export function useRecentlyViewed() {
  const { manager } = useServices();
  return useQuery({
    queryKey: savedKeys.recentlyViewed,
    queryFn: (): Promise<RecentlyViewedList> =>
      unwrap(recentlyViewedList({ client: manager.client })),
    enabled: useSignedIn(),
  });
}

export function useClearRecentlyViewed() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unwrapEmpty(recentlyViewedClear({ client: manager.client })),
    onSuccess: () => {
      queryClient.setQueryData<RecentlyViewedList>(savedKeys.recentlyViewed, { items: [] });
    },
  });
}

/**
 * Records one view of a listing on the account, once per page open, after it has loaded. Not
 * for signed-out viewers or the seller's own listing. Failures are ignored (a missed view is
 * harmless).
 */
export function useRecordView(listing: { id: string; sellerId: string } | null): void {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  const { status, user } = useAuth();
  const recorded = useRef<string | null>(null);
  const listingId = listing?.id ?? null;
  const own = listing !== null && user !== null && listing.sellerId === user.id;

  useEffect(() => {
    if (listingId === null || status !== 'signed-in' || own) return;
    if (recorded.current === listingId) return;
    recorded.current = listingId;
    unwrapEmpty(recentlyViewedRecord({ client: manager.client, body: { listingId } }))
      .then(() => queryClient.invalidateQueries({ queryKey: savedKeys.recentlyViewed }))
      .catch(() => undefined);
  }, [listingId, status, own, manager, queryClient]);
}

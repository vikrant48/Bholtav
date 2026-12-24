import {
  blocksCreate,
  blocksList,
  blocksRemove,
  blocksStatus,
  reportsCreate,
} from '@bholtav/api-client';
import type { BlockedUsersPage, CreateReportRequest, ReportCreated } from '@bholtav/validation';
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { chatKeys } from '@/lib/chat/queries';
import { offerKeys } from '@/lib/offers/queries';
import { unwrap, unwrapEmpty } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

/*
 * Reports and blocks (Step 19). Block data lives under `['me', …]`, so signing out clears it.
 * A block works both ways for contact and hides the blocked user's items from the blocker's
 * search and feeds; after a change those lists are fetched again.
 */

export const moderationKeys = {
  blocks: ['me', 'blocks'] as const,
  blockList: ['me', 'blocks', 'list'] as const,
  blockStatus: (userId: string) => ['me', 'blocks', 'status', userId] as const,
};

/** POST /v1/reports: reports a listing or a user (one open report per target). */
export function useCreateReport() {
  const { manager } = useServices();
  return useMutation({
    mutationFn: (body: CreateReportRequest): Promise<ReportCreated> =>
      unwrap(reportsCreate({ client: manager.client, body })),
  });
}

/** GET /v1/me/blocks: the users the caller blocked, newest first, page by page. */
export function useBlockedUsers() {
  const { manager } = useServices();
  const signedIn = useAuth().status === 'signed-in';
  return useInfiniteQuery({
    queryKey: moderationKeys.blockList,
    queryFn: ({ pageParam }): Promise<BlockedUsersPage> =>
      unwrap(
        blocksList({
          client: manager.client,
          ...(pageParam === null ? {} : { query: { cursor: pageParam } }),
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: signedIn,
  });
}

/**
 * GET /v1/blocks/{userId}: whether the caller blocked this user (the Block / Unblock button). Only
 * the caller's own block is reported, never one by the other user.
 */
export function useBlockedByMe(userId: string | null) {
  const { manager } = useServices();
  const signedIn = useAuth().status === 'signed-in';
  return useQuery({
    queryKey: moderationKeys.blockStatus(userId ?? ''),
    queryFn: async (): Promise<boolean> =>
      (await unwrap(blocksStatus({ client: manager.client, path: { userId: userId ?? '' } })))
        .blocked,
    enabled: signedIn && userId !== null,
    staleTime: 60_000,
  });
}

/** Everything a block or unblock changes: block data, chats, offers, search and feeds. */
function refreshAfterBlockChange(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: moderationKeys.blocks });
  void queryClient.invalidateQueries({ queryKey: chatKeys.all });
  void queryClient.invalidateQueries({ queryKey: offerKeys.listingStates });
  void queryClient.invalidateQueries({ queryKey: ['search'] });
  void queryClient.invalidateQueries({ queryKey: ['feed'] });
  void queryClient.invalidateQueries({ queryKey: ['listing'] });
}

/** POST /v1/blocks (block, idempotent) or DELETE /v1/blocks/{userId} (unblock). */
export function useSetBlocked() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, blocked }: { userId: string; blocked: boolean }): Promise<void> =>
      blocked
        ? unwrapEmpty(blocksCreate({ client: manager.client, body: { userId } }))
        : unwrapEmpty(blocksRemove({ client: manager.client, path: { userId } })),
    onSuccess: (_result, { userId, blocked }) => {
      queryClient.setQueryData(moderationKeys.blockStatus(userId), blocked);
      refreshAfterBlockChange(queryClient);
    },
  });
}

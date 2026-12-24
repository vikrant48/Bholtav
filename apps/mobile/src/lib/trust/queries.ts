import { reviewsListReceived, usersMine, usersProfile } from '@bholtav/api-client';
import type { MyTrust, PublicProfile, Review } from '@bholtav/validation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { unwrap } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';

/*
 * Public profiles, reviews received and the own Trust Score (Step 18). The generated client loses
 * `null` on nullable enums (`TrustSummary.responseTime`); the shared Zod types are exact and the
 * generated ones are assignable to them, so the app works with the shared types.
 */

export const trustKeys = {
  /** Public data of every user (profiles, reviews): refreshed after a review is sent. */
  users: ['users'] as const,
  profile: (userId: string) => ['users', userId, 'profile'] as const,
  reviews: (userId: string) => ['users', userId, 'reviews'] as const,
  /** Under `['me', …]`: cleared on sign-out. */
  mine: ['me', 'trust'] as const,
};

/** GET /v1/users/{id}/profile (public): name, photo, member since, city and trust summary. */
export function usePublicProfile(userId: string) {
  const { manager } = useServices();
  return useQuery({
    queryKey: trustKeys.profile(userId),
    queryFn: async (): Promise<PublicProfile> =>
      unwrap(usersProfile({ client: manager.client, path: { id: userId } })),
    staleTime: 60_000,
  });
}

/** GET /v1/users/{id}/reviews (public): visible reviews received, newest first, page by page. */
export function useUserReviews(userId: string, enabled = true) {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: trustKeys.reviews(userId),
    queryFn: async ({ pageParam }): Promise<{ items: Review[]; nextCursor: string | null }> =>
      unwrap(
        reviewsListReceived({
          client: manager.client,
          path: { id: userId },
          ...(pageParam === null ? {} : { query: { cursor: pageParam } }),
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    staleTime: 60_000,
    enabled,
  });
}

/** GET /v1/me/trust (owner only): own summary, score, points per part and hints. */
export function useMyTrust() {
  const { manager } = useServices();
  const signedIn = useAuth().status === 'signed-in';
  return useQuery({
    queryKey: trustKeys.mine,
    queryFn: async (): Promise<MyTrust> => unwrap(usersMine({ client: manager.client })),
    enabled: signedIn,
  });
}

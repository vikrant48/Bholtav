'use client';

import { adminAuthMe } from '@bholtav/api-client';
import { type AdminArea, type AdminMe, canAccessAdminArea } from '@bholtav/validation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { adminClient, unwrap } from './api';
import { adminSession, type AdminSessionStatus } from './session';

/** Query key of the signed-in staff member. */
export const ADMIN_ME_KEY = ['admin', 'me'] as const;

function serverStatus(): AdminSessionStatus {
  return 'unknown';
}

/** The session status (`unknown` until the first restore finished). */
export function useAdminSessionStatus(): AdminSessionStatus {
  return useSyncExternalStore(adminSession.subscribe, adminSession.getStatus, serverStatus);
}

/** Restores the session from the refresh cookie once per page load. */
export function useRestoreAdminSession(): void {
  useEffect(() => {
    void adminSession.restore();
  }, []);
}

/** The signed-in staff member (null while loading or signed out). */
export function useAdminMe(): { me: AdminMe | null; isLoading: boolean } {
  const status = useAdminSessionStatus();
  const query = useQuery({
    queryKey: ADMIN_ME_KEY,
    queryFn: async (): Promise<AdminMe> => unwrap(await adminAuthMe({ client: adminClient })),
    enabled: status === 'signed-in',
    staleTime: 5 * 60_000,
  });
  return {
    me: status === 'signed-in' ? (query.data ?? null) : null,
    isLoading: status === 'unknown' || (status === 'signed-in' && query.isPending),
  };
}

/** Whether the signed-in staff member's role may use an area of the panel. */
export function useCan(area: AdminArea): boolean {
  const { me } = useAdminMe();
  return me !== null && canAccessAdminArea(me.role, area);
}

/** Signs out on the server and drops every cached admin query. */
export function useSignOut(): () => Promise<void> {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    try {
      await adminSession.signOut();
    } finally {
      queryClient.clear();
    }
  }, [queryClient]);
}

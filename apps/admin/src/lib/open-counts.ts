'use client';

import {
  adminModerationListCases,
  adminReportsList,
  adminSupportTicketsList,
} from '@bholtav/api-client';
import { ADMIN_COUNTS_REFRESH_MS, type AdminArea, canAccessAdminArea } from '@bholtav/validation';
import { useQuery } from '@tanstack/react-query';
import { adminClient, unwrap } from './api';
import { useAdminMe } from './auth';
import type { NavCountKey } from './navigation';

/** Prefix of the open-count queries: invalidate it after resolving a case, report or ticket. */
export const OPEN_COUNTS_KEY = ['admin', 'open-counts'] as const;

export interface OpenCount {
  count: number;
  /** More than one page (100) is open. */
  more: boolean;
}

const LIMIT = '100';

const FETCHERS: Readonly<
  Record<NavCountKey, () => Promise<{ items: unknown[]; nextCursor: string | null }>>
> = {
  cases: async () =>
    unwrap(
      await adminModerationListCases({
        client: adminClient,
        query: { status: 'open', limit: LIMIT },
      }),
    ),
  reports: async () =>
    unwrap(
      await adminReportsList({ client: adminClient, query: { status: 'open', limit: LIMIT } }),
    ),
  tickets: async () =>
    unwrap(
      await adminSupportTicketsList({
        client: adminClient,
        query: { status: 'open', limit: LIMIT },
      }),
    ),
};

const AREA: Readonly<Record<NavCountKey, AdminArea>> = {
  cases: 'moderation',
  reports: 'reports',
  tickets: 'disputes',
};

/** Live open count (refetched every minute) for a navigation badge; null while unknown. */
export function useOpenCount(key: NavCountKey): OpenCount | null {
  const { me } = useAdminMe();
  const allowed = me !== null && canAccessAdminArea(me.role, AREA[key]);
  const query = useQuery({
    queryKey: [...OPEN_COUNTS_KEY, key],
    queryFn: async (): Promise<OpenCount> => {
      const page = await FETCHERS[key]();
      return { count: page.items.length, more: page.nextCursor !== null };
    },
    enabled: allowed,
    refetchInterval: ADMIN_COUNTS_REFRESH_MS,
    refetchIntervalInBackground: false,
  });
  return query.data ?? null;
}

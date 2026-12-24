'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { adminSession } from '@/lib/session';

/** Retries network and 5xx errors twice; never 4xx answers (they will not change). */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

export function createAdminQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 15_000, refetchOnWindowFocus: true },
      mutations: { retry: false },
    },
  });
}

/** Root client providers: TanStack Query; cached admin data is dropped when the session ends. */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createAdminQueryClient);

  useEffect(
    () =>
      adminSession.subscribe(() => {
        if (adminSession.status === 'signed-out') queryClient.clear();
      }),
    [queryClient],
  );

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

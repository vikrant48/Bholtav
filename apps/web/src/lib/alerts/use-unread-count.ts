'use client';

import { notificationsUnreadCount } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { ALERTS_CHANGED_EVENT, UNREAD_POLL_MS } from './alerts';

/**
 * The signed-in user's unread alert count (0 when signed out). Asked when the page opens, when the
 * tab becomes visible or focused again, after alerts were read, and every minute while visible.
 * No websockets: push arrives with Step 16.
 */
export function useUnreadCount(pollMs: number = UNREAD_POLL_MS): number {
  const { status, session, client } = useAuth();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [state, setState] = useState<{ userId: string; count: number } | null>(null);

  useEffect(() => {
    if (userId === null) return;
    let active = true;
    let inFlight = false;
    const load = async () => {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const { data } = await notificationsUnreadCount({ client });
        if (active && data !== undefined) setState({ userId, count: data.unreadCount });
      } catch {
        // Offline: keep the last count until the next try.
      } finally {
        inFlight = false;
      }
    };
    const refresh = () => {
      void load();
    };
    refresh();
    const timer = setInterval(refresh, pollMs);
    window.addEventListener('focus', refresh);
    window.addEventListener(ALERTS_CHANGED_EVENT, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(ALERTS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [client, pollMs, userId]);

  return userId !== null && state?.userId === userId ? state.count : 0;
}

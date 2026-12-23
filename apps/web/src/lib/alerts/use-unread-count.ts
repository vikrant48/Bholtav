'use client';

import { notificationsUnreadCount } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useChatRealtime } from '@/lib/chat/ChatRealtimeProvider';
import { ALERTS_CHANGED_EVENT, UNREAD_POLL_MS } from './alerts';

/**
 * The signed-in user's unread alert count (0 when signed out). Live: a `notification:created`
 * event on the realtime connection carries the new count (Step 16). Also asked when the page
 * opens, after a reconnect, when the tab becomes visible or focused again, after alerts were read,
 * and every minute while visible (in case the realtime connection is down).
 */
export function useUnreadCount(pollMs: number = UNREAD_POLL_MS): number {
  const { status, session, client } = useAuth();
  const realtime = useChatRealtime();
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
    const unsubscribe = [
      realtime?.on('notification', ({ unreadCount }) => {
        if (active) setState({ userId, count: unreadCount });
      }),
      realtime?.on('resync', refresh),
    ];
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(ALERTS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', refresh);
      for (const off of unsubscribe) off?.();
    };
  }, [client, pollMs, realtime, userId]);

  return userId !== null && state?.userId === userId ? state.count : 0;
}

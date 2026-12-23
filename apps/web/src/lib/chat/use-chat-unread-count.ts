'use client';

import { chatUnreadCount } from '@bholtav/api-client';
import { useEffect, useState } from 'react';
import { UNREAD_POLL_MS } from '@/lib/alerts/alerts';
import { useAuth } from '@/lib/auth/AuthProvider';
import { CHATS_CHANGED_EVENT } from './chat';
import { useChatRealtime } from './ChatRealtimeProvider';

/**
 * Unread chat messages of the signed-in user (0 when signed out), for the Chats tab badge. Asked
 * when the page opens, on live chat events (a message from someone else, a chat read in any tab,
 * a reconnect), after a chat was read here, when the tab is shown again, and every minute while
 * visible (in case the realtime connection is down).
 */
export function useChatUnreadCount(pollMs: number = UNREAD_POLL_MS): number {
  const { status, session, client } = useAuth();
  const realtime = useChatRealtime();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;
  const [state, setState] = useState<{ userId: string; count: number } | null>(null);

  useEffect(() => {
    if (userId === null) return;
    let active = true;
    let inFlight = false;
    let again = false;
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      if (inFlight) {
        // Ask once more afterwards: this answer may predate the event.
        again = true;
        return;
      }
      inFlight = true;
      try {
        const { data } = await chatUnreadCount({ client });
        if (active && data !== undefined) setState({ userId, count: data.unreadCount });
      } catch {
        // Offline: keep the last count until the next try.
      } finally {
        inFlight = false;
      }
      if (again && active) {
        again = false;
        await load();
      }
    };
    const refresh = () => {
      void load();
    };
    refresh();
    const timer = setInterval(refresh, pollMs);
    window.addEventListener('focus', refresh);
    window.addEventListener(CHATS_CHANGED_EVENT, refresh);
    document.addEventListener('visibilitychange', refresh);
    const unsubscribe = [
      realtime?.on('message', ({ message }) => {
        if (message.senderId !== userId) refresh();
      }),
      realtime?.on('read', ({ readerId }) => {
        if (readerId === userId) refresh();
      }),
      realtime?.on('resync', refresh),
    ];
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener(CHATS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', refresh);
      for (const off of unsubscribe) off?.();
    };
  }, [client, pollMs, realtime, userId]);

  return userId !== null && state?.userId === userId ? state.count : 0;
}

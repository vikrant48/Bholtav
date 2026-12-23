'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { env } from '@/env';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  ChatRealtime,
  type ChatRealtimeEvents,
  type ChatSocketFactory,
  type ConnectionState,
} from './realtime';
import { socketIoFactory } from './socket-io';

const ChatRealtimeContext = createContext<ChatRealtime | null>(null);

export interface ChatRealtimeProviderProps {
  /** Default: NEXT_PUBLIC_REALTIME_URL. */
  url?: string;
  /** Default: socket.io-client (tests pass a fake). */
  createSocket?: ChatSocketFactory;
  children: ReactNode;
}

/**
 * Opens one realtime connection while a user is signed in (and closes it on sign-out or when
 * another user signs in). Screens get it with useChatRealtime().
 */
export function ChatRealtimeProvider({
  url = env.NEXT_PUBLIC_REALTIME_URL,
  createSocket = socketIoFactory,
  children,
}: ChatRealtimeProviderProps) {
  const { status, session, getAccessToken } = useAuth();
  const userId = status === 'signed-in' ? (session?.user.id ?? null) : null;

  // Constructing opens nothing; the effect below starts and stops it.
  const realtime = useMemo(
    () =>
      userId === null ? null : new ChatRealtime({ url, getToken: getAccessToken, createSocket }),
    [createSocket, getAccessToken, url, userId],
  );

  useEffect(() => {
    if (realtime === null) return;
    realtime.start();
    return () => {
      realtime.stop();
    };
  }, [realtime]);

  return <ChatRealtimeContext.Provider value={realtime}>{children}</ChatRealtimeContext.Provider>;
}

/** The signed-in user's realtime connection; null when signed out (or outside the provider). */
export function useChatRealtime(): ChatRealtime | null {
  return useContext(ChatRealtimeContext);
}

const noSubscription = () => () => undefined;

/** The connection state for the indicator; null without a connection. */
export function useConnectionState(): ConnectionState | null {
  const realtime = useChatRealtime();
  return useSyncExternalStore(
    realtime?.subscribeState ?? noSubscription,
    () => realtime?.getState() ?? null,
    () => null,
  );
}

/** Calls the latest `listener` for every `event` while mounted. */
export function useChatEvent<E extends keyof ChatRealtimeEvents>(
  event: E,
  listener: (payload: ChatRealtimeEvents[E]) => void,
): void {
  const realtime = useChatRealtime();
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => {
    if (realtime === null) return;
    return realtime.on(event, (payload) => {
      latest.current(payload);
    });
  }, [event, realtime]);
}

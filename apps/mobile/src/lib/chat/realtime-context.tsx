import type { ChatMessage, ChatUnreadCount, Conversation, UnreadCount } from '@bholtav/api-client';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/lib/auth/auth-context';
import { applyNegotiation } from '@/lib/offers/queries';
import { savedKeys } from '@/lib/saved/queries';
import { useServices } from '@/lib/services';
import {
  addMessages,
  type ConversationPages,
  listWithMessage,
  listWithRead,
  type MessagePages,
  newestMessage,
  withMessage,
  withRead,
} from './cache';
import { chatKeys, fetchMessagesAfter, freshAccessToken } from './queries';
import { ChatRealtime, type RealtimeListener, type RealtimeState } from './realtime-client';

export interface ChatRealtimeValue {
  /** Null while signed out, or when the app has no realtime connection (tests). */
  realtime: ChatRealtime | null;
  state: RealtimeState;
  /**
   * Marks a chat as on screen (or not). Messages arriving in a chat on screen do not add to the
   * unread counts; the screen marks them read.
   */
  setActiveConversation: (conversationId: string, active: boolean) => void;
  /** Whether a chat is on screen now (its chat pushes are not shown as banners). */
  isConversationActive: (conversationId: string) => boolean;
}

const ChatRealtimeContext = createContext<ChatRealtimeValue>({
  realtime: null,
  state: 'idle',
  setActiveConversation: () => undefined,
  isConversationActive: () => false,
});

/** Puts a saved message into every cache that shows it (messages, the chat, the chat list). */
export function applyIncomingMessage(
  queryClient: QueryClient,
  message: ChatMessage,
  viewerId: string | null,
  onScreen: boolean,
): void {
  const { conversationId } = message;
  queryClient.setQueryData<MessagePages>(chatKeys.messages(conversationId), (current) =>
    addMessages(current, [message]),
  );
  queryClient.setQueryData<Conversation>(chatKeys.conversation(conversationId), (current) =>
    current === undefined ? current : withMessage(current, message, viewerId, !onScreen),
  );
  const list = listWithMessage(
    queryClient.getQueryData<ConversationPages>(chatKeys.list),
    message,
    viewerId,
    !onScreen,
  );
  if (list.found) queryClient.setQueryData(chatKeys.list, list.data);
  else void queryClient.invalidateQueries({ queryKey: chatKeys.list });
  const fromOther = message.senderId !== null && message.senderId !== viewerId;
  if (fromOther && !onScreen) {
    queryClient.setQueryData<ChatUnreadCount>(chatKeys.unread, (current) =>
      current === undefined ? current : { unreadCount: current.unreadCount + 1 },
    );
  }
}

/**
 * The app's realtime connection while signed in (one per session): it updates the cached chats
 * from `chat:message` / `chat:read`, offer cards from `offer:updated` and the Alerts badge from
 * `notification:created`, and after a reconnect
 * fetches the messages missed by every loaded chat (`?after=` its newest message). Reconnects
 * when the app returns to the foreground.
 */
export function ChatRealtimeProvider({ children }: { children: ReactNode }) {
  const { manager, chatSocket } = useServices();
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const [state, setState] = useState<RealtimeState>('idle');
  const active = useRef(new Map<string, number>());
  const viewerId = user?.id ?? null;
  const signedIn = status === 'signed-in';

  const setActiveConversation = useCallback((conversationId: string, on: boolean) => {
    const count = (active.current.get(conversationId) ?? 0) + (on ? 1 : -1);
    if (count > 0) active.current.set(conversationId, count);
    else active.current.delete(conversationId);
  }, []);

  const isConversationActive = useCallback(
    (conversationId: string) => active.current.has(conversationId),
    [],
  );

  // One connection per signed-in session. Creating it does not connect (the socket is created
  // with autoConnect off); the effect below connects it and disconnects it again.
  const realtime = useMemo(
    () =>
      signedIn && chatSocket !== undefined
        ? new ChatRealtime({
            createSocket: chatSocket,
            getToken: () => freshAccessToken(manager),
          })
        : null,
    [signedIn, chatSocket, manager],
  );

  useEffect(() => {
    if (realtime === null) return;
    const unsubscribe = realtime.subscribe({ state: setState });
    realtime.start();
    return () => {
      unsubscribe();
      realtime.stop();
      setState('idle');
    };
  }, [realtime]);

  // Cache updates from live events.
  useEffect(() => {
    if (realtime === null) return;
    const resync = async () => {
      void queryClient.invalidateQueries({ queryKey: chatKeys.list });
      void queryClient.invalidateQueries({ queryKey: chatKeys.unread });
      void queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
      void queryClient.invalidateQueries({ queryKey: savedKeys.notifications });
      const loaded = queryClient.getQueriesData<MessagePages>({ queryKey: chatKeys.messagesAll });
      await Promise.all(
        loaded.map(async ([key, data]) => {
          const newest = newestMessage(data);
          const conversationId = key[3];
          if (newest === null || typeof conversationId !== 'string') return;
          try {
            const missed = await fetchMessagesAfter(
              manager.client,
              conversationId,
              newest.createdAt,
            );
            queryClient.setQueryData<MessagePages>(key, (current) => addMessages(current, missed));
          } catch {
            // Fetched again when the chat is opened (its query is stale by then).
            void queryClient.invalidateQueries({ queryKey: key });
          }
        }),
      );
    };
    const listener: RealtimeListener = {
      message: ({ message }) => {
        applyIncomingMessage(
          queryClient,
          message,
          viewerId,
          active.current.has(message.conversationId),
        );
      },
      read: (event) => {
        queryClient.setQueryData<Conversation>(
          chatKeys.conversation(event.conversationId),
          (current) => (current === undefined ? current : withRead(current, event, viewerId)),
        );
        queryClient.setQueryData<ConversationPages>(chatKeys.list, (current) =>
          listWithRead(current, event, viewerId),
        );
        if (event.readerId === viewerId) {
          void queryClient.invalidateQueries({ queryKey: chatKeys.unread });
        }
      },
      offerUpdated: (event) => {
        applyNegotiation(queryClient, event.conversationId, event.negotiation);
      },
      notificationCreated: (event) => {
        // A new Alerts row (Step 16): the badge updates at once and the list is fetched again.
        queryClient.setQueryData<UnreadCount>(savedKeys.unreadCount, {
          unreadCount: event.unreadCount,
        });
        void queryClient.invalidateQueries({ queryKey: savedKeys.notificationPages });
      },
      resync: () => {
        void resync();
      },
    };
    return realtime.subscribe(listener);
  }, [realtime, queryClient, manager, viewerId]);

  // Back in the foreground: reconnect at once instead of waiting for the next retry.
  useEffect(() => {
    if (realtime === null) return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') realtime.wake();
    });
    return () => {
      subscription.remove();
    };
  }, [realtime]);

  const value = useMemo(
    () => ({ realtime, state, setActiveConversation, isConversationActive }),
    [realtime, state, setActiveConversation, isConversationActive],
  );
  return <ChatRealtimeContext value={value}>{children}</ChatRealtimeContext>;
}

export function useChatRealtime(): ChatRealtimeValue {
  return useContext(ChatRealtimeContext);
}

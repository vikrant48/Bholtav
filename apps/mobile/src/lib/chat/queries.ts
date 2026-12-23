import {
  type AuthSessionManager,
  type ChatMessage,
  type ChatUnreadCount,
  type Client,
  type Conversation,
  type ConversationsPage,
  chatGet,
  chatList,
  chatMarkRead,
  chatMessages,
  chatSend,
  chatStart,
  chatUnreadCount,
  type MessagesPage,
  type SendMessageRequest,
} from '@bholtav/api-client';
import { MAX_CHAT_PAGE_SIZE } from '@bholtav/validation';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { unwrap, unwrapEmpty } from '@/lib/sell/queries';
import { useServices } from '@/lib/services';
import { type ConversationPages, listWithoutUnread } from './cache';

/** Every chat query lives under `['me', …]`, so signing out clears it with the rest. */
export const chatKeys = {
  all: ['me', 'chats'] as const,
  list: ['me', 'chats', 'list'] as const,
  unread: ['me', 'chats', 'unread'] as const,
  conversations: ['me', 'chats', 'conversation'] as const,
  conversation: (id: string) => ['me', 'chats', 'conversation', id] as const,
  messagesAll: ['me', 'chats', 'messages'] as const,
  messages: (id: string) => ['me', 'chats', 'messages', id] as const,
};

/** Chat photos come as signed links valid for an hour: reload messages well before that. */
const MESSAGES_STALE_MS = 10 * 60_000;

/** Refresh the access token when it expires within this time (as the session manager does). */
const TOKEN_MARGIN_MS = 60_000;

/**
 * The access token for the realtime connection: the current one, or a fresh one when it expires
 * within a minute. Null when signed out.
 */
export async function freshAccessToken(
  manager: AuthSessionManager,
  now: () => number = Date.now,
): Promise<string | null> {
  const session = manager.session;
  if (session === null) return null;
  if (Date.parse(session.accessTokenExpiresAt) - now() > TOKEN_MARGIN_MS) {
    return session.accessToken;
  }
  try {
    return (await manager.refresh()).accessToken;
  } catch {
    // Offline: try with the old token; the server refuses it and the connection retries later.
    return manager.session?.accessToken ?? null;
  }
}

function useSignedIn(): boolean {
  return useAuth().status === 'signed-in';
}

/** The caller's chats (as buyer and seller), newest message first. */
export function useConversationPages() {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: chatKeys.list,
    queryFn: ({ pageParam }): Promise<ConversationsPage> =>
      unwrap(
        chatList({
          client: manager.client,
          query: pageParam === null ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: useSignedIn(),
  });
}

/** Unread messages over all chats (tab badge). Kept live by the realtime connection. */
export function useChatUnreadCount(): number {
  const { manager } = useServices();
  const count = useQuery({
    queryKey: chatKeys.unread,
    queryFn: (): Promise<ChatUnreadCount> => unwrap(chatUnreadCount({ client: manager.client })),
    enabled: useSignedIn(),
  });
  return count.data?.unreadCount ?? 0;
}

export function useConversation(id: string) {
  const { manager } = useServices();
  return useQuery({
    queryKey: chatKeys.conversation(id),
    queryFn: (): Promise<Conversation> => unwrap(chatGet({ client: manager.client, path: { id } })),
    enabled: useSignedIn(),
  });
}

/** A chat's messages: the first page is the newest; further pages go back in time. */
export function useMessagePages(conversationId: string) {
  const { manager } = useServices();
  return useInfiniteQuery({
    queryKey: chatKeys.messages(conversationId),
    queryFn: ({ pageParam }): Promise<MessagesPage> =>
      unwrap(
        chatMessages({
          client: manager.client,
          path: { id: conversationId },
          query: pageParam === null ? {} : { cursor: pageParam },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: useSignedIn(),
    staleTime: MESSAGES_STALE_MS,
  });
}

/**
 * The messages created after `after`, oldest first (resync after a reconnect). Asks again while
 * the API says there are more.
 */
export async function fetchMessagesAfter(
  client: Client,
  conversationId: string,
  after: string,
): Promise<ChatMessage[]> {
  const found: ChatMessage[] = [];
  let since = after;
  for (;;) {
    const page = await unwrap(
      chatMessages({
        client,
        path: { id: conversationId },
        query: { after: since, limit: String(MAX_CHAT_PAGE_SIZE) },
      }),
    );
    found.push(...page.items);
    const newest = page.items.at(-1);
    if (page.nextCursor === null || newest === undefined) return found;
    since = newest.createdAt;
  }
}

/** Sends a message. Retries must reuse the same `idempotencyKey` (the API then answers the same). */
export function sendChatMessage(
  client: Client,
  conversationId: string,
  body: SendMessageRequest,
  idempotencyKey: string,
): Promise<ChatMessage> {
  return unwrap(
    chatSend({
      client,
      path: { id: conversationId },
      headers: { 'Idempotency-Key': idempotencyKey },
      body,
    }),
  );
}

/** Opens (or creates) the caller's chat about a listing, as its buyer. */
export function useStartConversation() {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (listingId: string): Promise<Conversation> =>
      unwrap(chatStart({ client: manager.client, body: { listingId } })),
    onSuccess: (conversation) => {
      queryClient.setQueryData(chatKeys.conversation(conversation.id), conversation);
    },
  });
}

/** Marks a chat read up to a message; clears its unread count. Errors are ignored. */
export function useMarkChatRead(conversationId: string) {
  const { manager } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (lastReadMessageId: string) =>
      unwrapEmpty(
        chatMarkRead({
          client: manager.client,
          path: { id: conversationId },
          body: { lastReadMessageId },
        }),
      ),
    onSuccess: () => {
      queryClient.setQueryData<Conversation>(chatKeys.conversation(conversationId), (current) =>
        current === undefined ? current : { ...current, unreadCount: 0 },
      );
      queryClient.setQueryData<ConversationPages>(chatKeys.list, (current) =>
        listWithoutUnread(current, conversationId),
      );
      void queryClient.invalidateQueries({ queryKey: chatKeys.unread });
    },
  });
}

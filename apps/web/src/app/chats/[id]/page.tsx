import { pageMetadata } from '@/lib/i18n/metadata';
import { ChatScreen } from '@/screens/ChatScreen';

/** One chat: signed-in members only (RouteGuard + the API), client-rendered, never indexed. */
export const generateMetadata = pageMetadata('chat.list.title', { noindex: true });

export default async function ChatPage({ params }: PageProps<'/chats/[id]'>) {
  const { id } = await params;
  // A new screen per chat, so no state carries over from the previous one.
  return <ChatScreen key={id} conversationId={id} />;
}

import { pageMetadata } from '@/lib/i18n/metadata';
import { ChatsScreen } from '@/screens/ChatsScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('chat.list.title', { noindex: true });

export default function ChatsPage() {
  return <ChatsScreen />;
}

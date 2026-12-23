import { openChat } from '@/lib/navigation';
import { ChatsScreen } from '@/screens/chats-screen';

/** Chats tab: the user's chats as buyer and seller. */
export default function ChatsRoute() {
  return <ChatsScreen onOpenChat={openChat} />;
}

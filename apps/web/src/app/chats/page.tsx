import { pageMetadata } from '@/lib/i18n/metadata';
import { PlaceholderScreen } from '@/screens/PlaceholderScreen';

export const generateMetadata = pageMetadata('tabs.chats', { noindex: true });

export default function ChatsPage() {
  return <PlaceholderScreen title="tabs.chats" body="chats.placeholder" />;
}

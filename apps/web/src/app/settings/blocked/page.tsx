import { pageMetadata } from '@/lib/i18n/metadata';
import { BlockedUsersScreen } from '@/screens/BlockedUsersScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('block.list.title', { noindex: true });

export default function BlockedUsersPage() {
  return <BlockedUsersScreen />;
}

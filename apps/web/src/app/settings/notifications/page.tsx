import { pageMetadata } from '@/lib/i18n/metadata';
import { NotificationSettingsScreen } from '@/screens/NotificationSettingsScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('settings.notifications.title', { noindex: true });

export default function NotificationSettingsPage() {
  return <NotificationSettingsScreen />;
}

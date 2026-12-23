import { goBack } from '@/lib/navigation';
import { NotificationSettingsScreen } from '@/screens/notification-settings-screen';

/** Notification settings (`/notification-settings`): push per category and quiet hours. */
export default function NotificationSettingsRoute() {
  return <NotificationSettingsScreen onBack={goBack} />;
}

import { pageMetadata } from '@/lib/i18n/metadata';
import { SettingsScreen } from '@/screens/SettingsScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('settings.title', { noindex: true });

export default function SettingsPage() {
  return <SettingsScreen />;
}

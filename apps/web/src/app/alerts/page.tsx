import { pageMetadata } from '@/lib/i18n/metadata';
import { AlertsScreen } from '@/screens/AlertsScreen';

/** Signed-in only (RouteGuard), client-rendered and never indexed. */
export const generateMetadata = pageMetadata('alerts.title', { noindex: true });

export default function AlertsPage() {
  return <AlertsScreen />;
}
